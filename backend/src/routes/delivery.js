import { db } from "../db/connection.js";
import { logAudit } from "../services/auditService.js";
import {
  CloudError,
  cloudRequest,
  getCloudConfig,
  saveCloudConfig,
} from "../services/cloudClient.js";
import {
  getDeliverySyncStatus,
  getDeliveryWarehouseId,
  syncDelivery,
} from "../services/deliverySyncService.js";

// Orders live in pos-cloud. These routes check the POS login, keep the cloud
// key on this server and pass the request on.

export const STAFF_ROLES = ["admin", "manager", "warehouse"];

export default async function deliveryRoutes(fastify) {
  // Encapsulated: applies only to the routes of this plugin.
  fastify.setErrorHandler((err, req, reply) => {
    if (err instanceof CloudError)
      return reply
        .code(err.statusCode)
        .send({ error: err.message, code: err.code, details: err.details });
    if (err.statusCode && err.statusCode < 500)
      return reply.code(err.statusCode).send({ error: err.message });
    req.log.error(err);
    return reply.code(500).send({ error: "Ошибка сервера", code: "server_error" });
  });

  const roles = (allowed) => ({
    onRequest: [
      fastify.authenticate,
      async (req, reply) => {
        if (!allowed.includes(req.user.role))
          return reply.code(403).send({ error: "Недостаточно прав", code: "forbidden" });
      },
    ],
  });
  const staff = roles(STAFF_ROLES);
  const manager = roles(["admin", "manager"]);

  // ── Orders ─────────────────────────────────────────────────────

  const orderPath = (id) => `/api/delivery/pos/orders/${encodeURIComponent(id)}`;

  fastify.get("/api/delivery/orders", staff, async (req) => {
    const query = new URLSearchParams({ role: req.user.role });
    for (const key of ["status", "search", "page", "limit"])
      if (req.query[key] !== undefined) query.set(key, req.query[key]);
    return cloudRequest("GET", `/api/delivery/pos/orders?${query}`);
  });

  fastify.get("/api/delivery/orders/:id", staff, async (req) =>
    cloudRequest("GET", `${orderPath(req.params.id)}?role=${req.user.role}`),
  );

  fastify.post("/api/delivery/orders/:id/status", staff, async (req) => {
    const { status, delivery_fee, payment_method, reason } = req.body || {};
    const { id, name, role } = req.user;
    // The cloud checks its copy of the stock, so make that copy current first.
    await syncDelivery();
    const order = await cloudRequest("POST", `${orderPath(req.params.id)}/status`, {
      status, delivery_fee, payment_method, reason, actor: { id, name, role },
    });
    await syncDelivery(); // moves stock and records the sale here
    return order;
  });

  // ── Couriers, kept in the cloud ────────────────────────────────
  // They use their own app and are not POS users.

  const courierPath = (id) => `/api/delivery/pos/couriers/${encodeURIComponent(id)}`;
  const logCourier = (req, action, courier, details) =>
    logAudit({
      action,
      actor: req.user,
      target: { type: "courier", id: courier.id, name: courier.name },
      details,
      ip: req.ip,
    });

  fastify.get("/api/delivery/couriers", manager, async () =>
    cloudRequest("GET", "/api/delivery/pos/couriers"),
  );

  fastify.post("/api/delivery/couriers", manager, async (req, reply) => {
    const { name, phone } = req.body || {};
    const courier = await cloudRequest("POST", "/api/delivery/pos/couriers", { name, phone });
    await logCourier(req, "courier_create", courier);
    return reply.code(201).send(courier);
  });

  fastify.put("/api/delivery/couriers/:id", manager, async (req) => {
    const { name, phone, is_active } = req.body || {};
    const courier = await cloudRequest("PUT", courierPath(req.params.id), { name, phone, is_active });
    await logCourier(req, "courier_edit", courier, { name, phone, is_active });
    return courier;
  });

  // The app reads the server address and the code from one QR code.
  fastify.post("/api/delivery/couriers/:id/login-code", manager, async (req) => {
    const { code, expires_at } = await cloudRequest("POST", `${courierPath(req.params.id)}/login-code`);
    const { url } = getCloudConfig();
    await logCourier(req, "courier_login_code", { id: Number(req.params.id) });
    return { code, expires_at, server: url, login_url: `${url}/courier-login?code=${code}` };
  });

  fastify.put("/api/delivery/orders/:id/courier", manager, async (req) => {
    const order = await cloudRequest("PUT", `${orderPath(req.params.id)}/courier`, {
      courier_id: req.body?.courier_id ?? null,
    });
    await logAudit({
      action: "delivery_courier",
      actor: req.user,
      target: { type: "delivery_order", id: order.id },
      details: { courier_id: order.courier_id, courier: order.courier_name },
      ip: req.ip,
    });
    return order;
  });

  // ── Android apps, downloaded by phones straight from the cloud ─
  // For any login: the staff app looks here for updates.

  fastify.get("/api/delivery/apps", { onRequest: [fastify.authenticate] }, async () => {
    const { url } = getCloudConfig();
    const apps = await cloudRequest("GET", "/api/delivery/pos/apps");
    return apps.map((app) => ({ ...app, url: `${url}${app.url}` }));
  });

  // ── Products offered for delivery ──────────────────────────────
  // Local data, so this works without the cloud. Same order as in the mini
  // app, with the stock of the delivery warehouse.

  fastify.get("/api/delivery/products", manager, async () =>
    db
      .prepare(
        `SELECT p.id, p.name, p.price, p.unit, p.image_url, p.low_stock_threshold,
                c.name AS category_name, COALESCE(ws.stock_qty, 0) AS stock_qty,
                (SELECT group_concat(barcode, ' ') FROM product_barcodes WHERE product_id=p.id) AS barcodes
         FROM products p
         LEFT JOIN categories c ON c.id=p.category_id
         LEFT JOIN warehouse_stock ws ON ws.product_id=p.id AND ws.warehouse_id=?
         WHERE p.is_active=1 AND p.delivery_enabled=1
         ORDER BY CASE WHEN p.sort_order > 0 THEN 0 ELSE 1 END, p.sort_order, p.name, p.id`,
      )
      .all(getDeliveryWarehouseId()),
  );

  // ── Connection to pos-cloud ────────────────────────────────────

  // The key is write-only, like the bot token.
  const cloudView = () => {
    const { url, key } = getCloudConfig();
    return { url, api_key_set: !!key, ...getDeliverySyncStatus() };
  };

  fastify.get("/api/delivery/cloud", manager, async () => cloudView());

  fastify.put("/api/delivery/cloud", manager, async (req) => {
    const bad = (msg) => {
      throw new CloudError(400, "invalid_settings", msg);
    };
    const current = getCloudConfig();
    const url = String(req.body?.url ?? "").trim().replace(/\/+$/, "");
    if (!URL.canParse(url) || !/^https?:\/\/[^\s?#]+$/.test(url))
      bad("Адрес облака должен начинаться с https://");
    let key = String(req.body?.api_key ?? "").trim();
    // Otherwise a changed address would receive the saved key.
    if (!key && url !== current.url) bad("Введите ключ API для нового адреса");
    key ||= current.key;
    if (!key) bad("Введите ключ API");
    if (!/^[\x21-\x7e]+$/.test(key)) bad("Неверный ключ API");

    // Save only a connection that works.
    await cloudRequest("GET", "/api/delivery/pos/settings", undefined, { config: { url, key } });
    saveCloudConfig({ url, key });
    await logAudit({
      action: "settings_change",
      actor: req.user,
      details: { keys: ["cloud_url", "cloud_api_key"] },
      ip: req.ip,
    });
    await syncDelivery();
    return cloudView();
  });

  // ── Bot and shop settings, stored in the cloud ─────────────────

  const settingsView = (cloud) => ({ ...cloud, warehouse_id: getDeliveryWarehouseId() });

  fastify.get("/api/delivery/settings", manager, async () =>
    settingsView(await cloudRequest("GET", "/api/delivery/pos/settings")),
  );

  fastify.put("/api/delivery/settings", manager, async (req) => {
    const { enabled, open_time, close_time, staff_chat_id, bot_token, warehouse_id } =
      req.body || {};

    const owner = db.prepare("SELECT value FROM settings WHERE key='telegram_bot_token'").get();
    // Two getUpdates loops on one token steal each other's messages.
    if (bot_token && owner?.value?.trim() === String(bot_token).trim())
      throw new CloudError(400, "invalid_settings", "Для доставки нужен отдельный бот, а не бот владельца");
    if (
      warehouse_id !== undefined &&
      !db.prepare("SELECT id FROM warehouses WHERE id=? AND is_active=1").get(Number(warehouse_id))
    )
      throw new CloudError(400, "invalid_settings", "Склад не найден");

    const { url } = getCloudConfig();
    const saved = await cloudRequest("PUT", "/api/delivery/pos/settings", {
      enabled, open_time, close_time, staff_chat_id, bot_token,
      // The cloud serves the mini app; Telegram opens only https pages.
      app_url: url.startsWith("https://") ? `${url}/delivery/` : "",
    });
    if (warehouse_id !== undefined)
      db.prepare(
        "INSERT INTO settings (key, value) VALUES ('delivery_warehouse_id', ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value",
      ).run(String(Number(warehouse_id)));
    await logAudit({
      action: "settings_change",
      actor: req.user,
      details: { keys: Object.keys(req.body || {}).map((k) => `delivery_${k}`) },
      ip: req.ip,
    });
    await syncDelivery();
    return settingsView(saved);
  });
}
