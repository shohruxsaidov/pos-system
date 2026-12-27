import {
  DeliveryError,
  STAFF_ROLES,
  allowedStatuses,
  createOrder,
  customerView,
  getCatalog,
  getCustomer,
  getCustomerOrder,
  getDeliverySettings,
  getOrder,
  isOpen,
  listCustomerOrders,
  listOrders,
  saveDeliverySettings,
  setCustomerLang,
  upsertCustomer,
} from "../services/deliveryService.js";
import {
  afterOrderCreated,
  applyStatus,
  getBotStatus,
  startDeliveryBot,
} from "../services/deliveryBotService.js";
import { logAudit } from "../services/auditService.js";
import { verifyInitData } from "../utils/telegramInitData.js";

export default async function deliveryRoutes(fastify) {
  // Encapsulated: applies only to the routes of this plugin.
  fastify.setErrorHandler((err, req, reply) => {
    if (err instanceof DeliveryError)
      return reply
        .code(err.statusCode)
        .send({ error: err.message, code: err.code, details: err.details });
    if (err.statusCode && err.statusCode < 500)
      return reply.code(err.statusCode).send({ error: err.message });
    req.log.error(err);
    return reply.code(500).send({ error: "Ошибка сервера", code: "server_error" });
  });

  // ── Customer mini app ──────────────────────────────────────────

  // Authorization: tma <Telegram.WebApp.initData>
  async function customerAuth(req, reply) {
    const [scheme, ...rest] = (req.headers.authorization || "").split(" ");
    const user =
      scheme === "tma" && verifyInitData(rest.join(" "), getDeliverySettings().bot_token);
    if (!user) return reply.code(401).send({ error: "Unauthorized", code: "unauthorized" });
    req.customer = upsertCustomer(user);
  }
  const customer = { onRequest: [customerAuth] };

  const profile = (c) => {
    const s = getDeliverySettings();
    return {
      customer: {
        name: c.name,
        phone: c.phone,
        lang: c.lang,
        lat: c.lat,
        lng: c.lng,
        address: c.address,
      },
      shop: {
        name: s.store_name,
        is_open: isOpen(s),
        enabled: s.enabled,
        open_time: s.open_time,
        close_time: s.close_time,
      },
    };
  };

  fastify.get("/api/delivery/app/me", customer, async (req) => profile(req.customer));

  fastify.put("/api/delivery/app/me", customer, async (req) => {
    setCustomerLang(req.customer.id, req.body?.lang);
    return profile(getCustomer(req.customer.id));
  });

  fastify.get("/api/delivery/app/catalog", customer, async () => getCatalog());

  fastify.get("/api/delivery/app/orders", customer, async (req) =>
    listCustomerOrders(req.customer.id),
  );

  fastify.post("/api/delivery/app/orders", customer, async (req, reply) => {
    const { order, created } = createOrder(req.customer.id, req.body);
    if (created) afterOrderCreated(order);
    return reply.code(created ? 201 : 200).send(customerView(order));
  });

  fastify.post("/api/delivery/app/orders/:id/cancel", customer, async (req) => {
    const order = getCustomerOrder(req.customer.id, Number(req.params.id));
    const actor = { type: "customer", id: req.customer.id, name: req.customer.name };
    return customerView(await applyStatus(order.id, "cancelled", actor, {}, req.ip));
  });

  // ── Staff ──────────────────────────────────────────────────────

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

  const staffView = (order, user) => ({
    ...order,
    allowed_statuses: allowedStatuses(order, user.role),
  });

  fastify.get("/api/delivery/orders", staff, async (req) => {
    const result = listOrders(req.query);
    return { ...result, data: result.data.map((o) => staffView(o, req.user)) };
  });

  fastify.get("/api/delivery/orders/:id", staff, async (req) =>
    staffView(getOrder(Number(req.params.id)), req.user),
  );

  fastify.post("/api/delivery/orders/:id/status", staff, async (req) => {
    const { status, delivery_fee, payment_method, reason } = req.body || {};
    const { id, name, role } = req.user;
    const order = await applyStatus(
      Number(req.params.id),
      status,
      { type: "staff", id, name, role },
      { delivery_fee, payment_method, reason },
      req.ip,
    );
    return staffView(order, req.user);
  });

  // The token is write-only: clients learn whether one is set, not its value.
  const settingsView = () => {
    const { bot_token, store_name, ...rest } = getDeliverySettings();
    return { ...rest, bot_token_set: !!bot_token, bot: getBotStatus() };
  };

  fastify.get("/api/delivery/settings", manager, async () => settingsView());

  fastify.put("/api/delivery/settings", manager, async (req) => {
    const keys = saveDeliverySettings(req.body || {});
    await logAudit({
      action: "settings_change",
      actor: req.user,
      details: { keys: keys.map((k) => `delivery_${k}`) },
      ip: req.ip,
    });
    startDeliveryBot();
    return settingsView();
  });
}
