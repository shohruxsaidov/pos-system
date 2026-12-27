import { db } from "../db/connection.js";
import { roundMoney, sumMoney } from "../utils/money.js";

// This service uses the raw synchronous `db` handle rather than `pool`:
//  - db.transaction() can't interleave with other requests on the shared
//    connection, so stock checks and deductions are atomic;
//  - `pool` JSON-parses any text starting with "[" or "{", which would mangle
//    customer-typed addresses and comments.

export const STATUSES = [
  "created",
  "confirmed",
  "packed",
  "delivering",
  "delivered",
  "cancelled",
];
const RANK = { created: 0, confirmed: 1, packed: 2, delivering: 3, delivered: 4 };
export const STAFF_ROLES = ["admin", "manager", "warehouse"];
const MANAGER_ROLES = ["admin", "manager"];
export const PAYMENT_METHODS = ["cash", "uzcard", "humo"];

const MAX_QTY = 999;
const MAX_LINES = 100;
const MAX_UNCONFIRMED_ORDERS = 5;

/** `code` is stable for clients to translate; `message` is for staff UIs. */
export class DeliveryError extends Error {
  constructor(statusCode, code, message, details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

const now = () => new Date().toISOString();

// ── Settings ─────────────────────────────────────────────────────

export function getDeliverySettings() {
  const rows = db
    .prepare(
      "SELECT key, value FROM settings WHERE key LIKE 'delivery\\_%' ESCAPE '\\' OR key = 'store_name'",
    )
    .all();
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    enabled: s.delivery_enabled === "true",
    bot_token: s.delivery_bot_token || "",
    staff_chat_id: s.delivery_staff_chat_id || "",
    app_url: s.delivery_app_url || "",
    warehouse_id: parseInt(s.delivery_warehouse_id, 10) || 1,
    open_time: s.delivery_open_time || "09:00",
    close_time: s.delivery_close_time || "21:00",
    store_name: s.store_name || "",
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function saveDeliverySettings(input) {
  const updates = {};
  const bad = (msg) => {
    throw new DeliveryError(400, "invalid_settings", msg);
  };

  if (input.enabled !== undefined) updates.enabled = input.enabled ? "true" : "false";
  // An empty token means "unchanged": the UI never receives the saved one.
  if (input.bot_token) {
    const token = String(input.bot_token).trim();
    if (!/^\d+:[\w-]{30,}$/.test(token)) bad("Неверный формат токена бота");
    const owner = db
      .prepare("SELECT value FROM settings WHERE key='telegram_bot_token'")
      .get();
    // Two getUpdates loops on one token steal each other's messages.
    if (owner?.value?.trim() === token)
      bad("Для доставки нужен отдельный бот, а не бот владельца");
    updates.bot_token = token;
  }
  if (input.staff_chat_id !== undefined) {
    const id = String(input.staff_chat_id).trim();
    if (id && !/^-?\d+$/.test(id)) bad("ID чата сотрудников должен быть числом");
    updates.staff_chat_id = id;
  }
  if (input.app_url !== undefined) {
    const url = String(input.app_url).trim();
    if (url && !/^https:\/\/\S+$/.test(url))
      bad("Адрес мини-приложения должен начинаться с https://");
    updates.app_url = url;
  }
  if (input.warehouse_id !== undefined) {
    const wh = db
      .prepare("SELECT id FROM warehouses WHERE id=? AND is_active=1")
      .get(Number(input.warehouse_id));
    if (!wh) bad("Склад не найден");
    updates.warehouse_id = String(wh.id);
  }
  for (const key of ["open_time", "close_time"]) {
    if (input[key] === undefined) continue;
    if (!TIME_RE.test(input[key])) bad("Время должно быть в формате ЧЧ:ММ");
    updates[key] = input[key];
  }

  const stmt = db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value=excluded.value",
  );
  db.transaction(() => {
    for (const [k, v] of Object.entries(updates)) stmt.run(`delivery_${k}`, v);
  })();
  return Object.keys(updates);
}

/** Uses the server's local time zone, as reports and cron jobs do. */
export function isOpen(settings, at = new Date()) {
  if (!settings.enabled) return false;
  const minutes = (t) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + m;
  };
  const cur = at.getHours() * 60 + at.getMinutes();
  const open = minutes(settings.open_time);
  const close = minutes(settings.close_time);
  if (open === close) return true; // round the clock
  return open < close
    ? cur >= open && cur < close
    : cur >= open || cur < close; // past midnight
}

// ── Customers ────────────────────────────────────────────────────

export function upsertCustomer(tgUser) {
  const name = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(" ");
  return db
    .prepare(
      `INSERT INTO delivery_customers (telegram_id, name, username, lang, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (telegram_id) DO UPDATE SET name=excluded.name, username=excluded.username
       RETURNING *`,
    )
    .get(
      String(tgUser.id),
      name,
      tgUser.username || null,
      tgUser.language_code === "ru" ? "ru" : "uz",
      now(),
    );
}

export function setCustomerPhone(customerId, phone) {
  const digits = String(phone).replace(/\D/g, "");
  db.prepare("UPDATE delivery_customers SET phone=? WHERE id=?").run(
    `+${digits}`,
    customerId,
  );
}

export function setCustomerLang(customerId, lang) {
  if (!["uz", "ru"].includes(lang))
    throw new DeliveryError(400, "invalid_lang", "lang must be uz or ru");
  db.prepare("UPDATE delivery_customers SET lang=? WHERE id=?").run(lang, customerId);
}

export function getCustomer(id) {
  return db.prepare("SELECT * FROM delivery_customers WHERE id=?").get(id);
}

/** The active POS user linked to a Telegram account, or undefined. */
export function getStaffByTelegramId(telegramId) {
  return db
    .prepare(
      "SELECT id, name, role FROM users WHERE telegram_id=? AND is_active=1",
    )
    .get(String(telegramId));
}

// ── Catalog ──────────────────────────────────────────────────────

export function getCatalog() {
  const { warehouse_id } = getDeliverySettings();
  const products = db
    .prepare(
      `SELECT p.id, p.name, p.price, p.unit, p.image_url, p.category_id,
              COALESCE(ws.stock_qty, 0) AS stock_qty
       FROM products p
       LEFT JOIN warehouse_stock ws ON ws.product_id=p.id AND ws.warehouse_id=?
       WHERE p.is_active=1 AND p.delivery_enabled=1
       ORDER BY CASE WHEN p.sort_order > 0 THEN 0 ELSE 1 END, p.sort_order, p.name`,
    )
    .all(warehouse_id)
    .map(({ stock_qty, ...p }) => ({
      ...p,
      available: Math.min(MAX_QTY, Math.max(0, Math.floor(stock_qty))),
    }));
  const used = new Set(products.map((p) => p.category_id));
  const categories = db
    .prepare("SELECT id, name, color FROM categories ORDER BY id")
    .all()
    .filter((c) => used.has(c.id));
  return { categories, products };
}

// ── Orders: reading ──────────────────────────────────────────────

export function getOrder(id) {
  const order = db.prepare("SELECT * FROM delivery_orders WHERE id=?").get(id);
  if (!order) throw new DeliveryError(404, "not_found", "Заказ не найден");
  order.items = db
    .prepare("SELECT * FROM delivery_order_items WHERE order_id=? ORDER BY id")
    .all(id);
  order.events = db
    .prepare("SELECT * FROM delivery_order_events WHERE order_id=? ORDER BY id")
    .all(id);
  return order;
}

export function getOrderByRef(ref) {
  return db.prepare("SELECT * FROM delivery_orders WHERE ref_no=?").get(ref);
}

export function listOrders({ status, search, page = 1, limit = 50 } = {}) {
  page = Math.max(1, parseInt(page, 10) || 1);
  limit = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
  const where = ["1=1"];
  const params = [];
  if (status === "active") {
    where.push("status NOT IN ('delivered','cancelled')");
  } else if (STATUSES.includes(status)) {
    where.push("status=?");
    params.push(status);
  }
  if (search) {
    where.push("(ref_no LIKE ? OR phone LIKE ? OR customer_name LIKE ?)");
    params.push(...Array(3).fill(`%${search}%`));
  }
  const clause = where.join(" AND ");
  const data = db
    .prepare(
      `SELECT o.*, (SELECT COUNT(*) FROM delivery_order_items i WHERE i.order_id=o.id) AS item_count
       FROM delivery_orders o WHERE ${clause} ORDER BY o.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, (page - 1) * limit);
  const { n } = db
    .prepare(`SELECT COUNT(*) AS n FROM delivery_orders WHERE ${clause}`)
    .get(...params);
  const counts = Object.fromEntries(
    db
      .prepare("SELECT status, COUNT(*) AS n FROM delivery_orders GROUP BY status")
      .all()
      .map((r) => [r.status, r.n]),
  );
  return { data, total: n, page, limit, counts };
}

export function listCustomerOrders(customerId) {
  return db
    .prepare("SELECT id FROM delivery_orders WHERE customer_id=? ORDER BY id DESC LIMIT 30")
    .all(customerId)
    .map((r) => customerView(getOrder(r.id)));
}

export function getCustomerOrder(customerId, id) {
  const order = getOrder(id);
  // Same answer as a missing order, so ids of other customers don't leak.
  if (order.customer_id !== customerId)
    throw new DeliveryError(404, "not_found", "Заказ не найден");
  return order;
}

/** What a customer may see of an order: no staff names or internal ids. */
export function customerView(o) {
  return {
    id: o.id,
    ref_no: o.ref_no,
    status: o.status,
    address: o.address,
    comment: o.comment,
    subtotal: o.subtotal,
    delivery_fee: o.delivery_fee,
    total: o.total,
    created_at: o.created_at,
    can_cancel: customerCanCancel(o),
    items: o.items.map((i) => ({
      product_id: i.product_id,
      name: i.product_name,
      unit: i.unit,
      qty: i.qty,
      unit_price: i.unit_price,
      subtotal: i.subtotal,
    })),
    events: o.events.map((e) => ({ status: e.to_status, at: e.created_at })),
  };
}

const customerCanCancel = (o) => ["created", "confirmed"].includes(o.status);

// ── Orders: creating ─────────────────────────────────────────────

function text(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function coordinate(value, limit) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > limit)
    throw new DeliveryError(400, "invalid_location", "Неверные координаты");
  return n;
}

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length)
    throw new DeliveryError(400, "empty_basket", "Корзина пуста");
  if (items.length > MAX_LINES)
    throw new DeliveryError(400, "invalid_items", "Слишком много позиций");
  const qtyById = new Map();
  for (const item of items) {
    const id = Number(item?.product_id);
    const qty = Number(item?.qty);
    if (!Number.isInteger(id) || !Number.isInteger(qty) || qty < 1)
      throw new DeliveryError(400, "invalid_items", "Неверное количество товара");
    qtyById.set(id, (qtyById.get(id) || 0) + qty);
  }
  for (const qty of qtyById.values())
    if (qty > MAX_QTY)
      throw new DeliveryError(400, "invalid_items", "Слишком большое количество");
  return qtyById;
}

/** Returns { order, created }; created is false when a retry hit client_ref. */
export const createOrder = db.transaction((customerId, input) => {
  const customer = getCustomer(customerId);
  const clientRef = text(input?.client_ref, 64);
  if (!clientRef)
    throw new DeliveryError(400, "invalid_request", "client_ref required");

  const existing = db
    .prepare("SELECT id FROM delivery_orders WHERE customer_id=? AND client_ref=?")
    .get(customerId, clientRef);
  if (existing) return { order: getOrder(existing.id), created: false };

  const settings = getDeliverySettings();
  if (!isOpen(settings))
    throw new DeliveryError(409, "closed", "Приём заказов сейчас закрыт");
  if (!customer.phone)
    throw new DeliveryError(400, "phone_required", "Нужен номер телефона");

  const address = text(input.address, 500);
  if (address.length < 3)
    throw new DeliveryError(400, "address_required", "Укажите адрес");
  let lat = coordinate(input.lat, 90);
  let lng = coordinate(input.lng, 180);
  if (lat === null || lng === null) lat = lng = null;

  const { n } = db
    .prepare(
      "SELECT COUNT(*) AS n FROM delivery_orders WHERE customer_id=? AND status='created'",
    )
    .get(customerId);
  if (n >= MAX_UNCONFIRMED_ORDERS)
    throw new DeliveryError(429, "too_many_orders", "Слишком много новых заказов");

  // Names, prices and stock always come from the database, never the client.
  const findProduct = db.prepare(
    `SELECT p.id, p.name, p.unit, p.price, COALESCE(ws.stock_qty, 0) AS stock_qty
     FROM products p
     LEFT JOIN warehouse_stock ws ON ws.product_id=p.id AND ws.warehouse_id=?
     WHERE p.id=? AND p.is_active=1 AND p.delivery_enabled=1`,
  );
  const lines = [];
  const shortages = [];
  for (const [productId, qty] of normalizeItems(input.items)) {
    const p = findProduct.get(settings.warehouse_id, productId);
    const available = p ? Math.max(0, Math.floor(p.stock_qty)) : 0;
    if (available < qty) {
      shortages.push({ product_id: productId, name: p?.name ?? null, available });
      continue;
    }
    lines.push({ ...p, qty, subtotal: roundMoney(p.price * qty) });
  }
  if (shortages.length)
    throw new DeliveryError(409, "out_of_stock", "Недостаточно товара", shortages);

  const subtotal = sumMoney(lines.map((l) => l.subtotal));
  // A price changed after the customer loaded the catalog: make them look again.
  if (
    input.expected_subtotal !== undefined &&
    Math.abs(Number(input.expected_subtotal) - subtotal) > 0.001
  )
    throw new DeliveryError(409, "price_changed", "Цены изменились");

  const ts = now();
  const { next } = db
    .prepare("SELECT COALESCE(MAX(id), 0) + 1 AS next FROM delivery_orders")
    .get();
  const refNo = `DLV-${ts.slice(0, 10).replace(/-/g, "")}-${String(next).padStart(4, "0")}`;

  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO delivery_orders
         (ref_no, client_ref, customer_id, customer_name, phone, lat, lng, address,
          comment, warehouse_id, subtotal, total, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      refNo, clientRef, customerId, customer.name, customer.phone, lat, lng, address,
      text(input.comment, 500) || null, settings.warehouse_id, subtotal, subtotal, ts, ts,
    );
  const orderId = Number(lastInsertRowid);

  const addItem = db.prepare(
    `INSERT INTO delivery_order_items (order_id, product_id, product_name, unit, qty, unit_price, subtotal)
     VALUES (?,?,?,?,?,?,?)`,
  );
  for (const l of lines)
    addItem.run(orderId, l.id, l.name, l.unit, l.qty, l.price, l.subtotal);

  db.prepare("UPDATE delivery_customers SET lat=?, lng=?, address=? WHERE id=?").run(
    lat, lng, address, customerId,
  );
  addEvent(orderId, null, "created", { type: "customer", name: customer.name }, ts);
  return { order: getOrder(orderId), created: true };
});

function addEvent(orderId, from, to, actor, ts) {
  db.prepare(
    `INSERT INTO delivery_order_events (order_id, from_status, to_status, actor_type, actor_id, actor_name, created_at)
     VALUES (?,?,?,?,?,?,?)`,
  ).run(orderId, from, to, actor.type, actor.id ?? null, actor.name ?? null, ts);
}

// ── Orders: status flow ──────────────────────────────────────────

/** Statuses this role may move the order to now; UIs build buttons from it. */
export function allowedStatuses(order, role) {
  const rank = RANK[order.status];
  if (rank === undefined || rank === RANK.delivered) return [];
  const isManager = MANAGER_ROLES.includes(role);
  if (!isManager && role !== "warehouse") return [];
  // Warehouse staff can't take an order past the manager's confirmation.
  if (!isManager && rank < RANK.confirmed) return [];
  const forward = Object.keys(RANK).filter((s) => RANK[s] > rank);
  return isManager ? [...forward, "cancelled"] : forward;
}

function moveStock(order, sign) {
  const stmt = db.prepare(
    `INSERT INTO warehouse_stock (warehouse_id, product_id, stock_qty, updated_at)
     VALUES (@wh, @product, @delta, @ts)
     ON CONFLICT (warehouse_id, product_id)
     DO UPDATE SET stock_qty = warehouse_stock.stock_qty + @delta, updated_at=@ts`,
  );
  for (const i of order.items)
    stmt.run({ wh: order.warehouse_id, product: i.product_id, delta: sign * i.qty, ts: now() });
}

function assertStock(order) {
  const stmt = db.prepare(
    "SELECT stock_qty FROM warehouse_stock WHERE warehouse_id=? AND product_id=?",
  );
  const shortages = order.items
    .map((i) => ({
      product_id: i.product_id,
      name: i.product_name,
      need: i.qty,
      available: stmt.get(order.warehouse_id, i.product_id)?.stock_qty ?? 0,
    }))
    .filter((s) => s.available < s.need);
  if (shortages.length)
    throw new DeliveryError(
      409,
      "out_of_stock",
      "Недостаточно товара: " +
        shortages.map((s) => `${s.name} (нужно ${s.need}, есть ${s.available})`).join(", "),
      shortages,
    );
}

/** The POS sale for a delivered order. Stock already left on confirmation. */
function createSale(order, actor, method, ts) {
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO transactions
         (ref_no, cashier_id, subtotal, delivery_fee, total, payment_method, warehouse_id, client_ref, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      `TXN-${order.ref_no}`, actor.id, order.subtotal, order.delivery_fee, order.total,
      method === "cash" ? "cash" : "card", order.warehouse_id, order.ref_no, ts,
    );
  const txnId = Number(lastInsertRowid);
  const cost = db.prepare("SELECT cost FROM products WHERE id=?");
  const addItem = db.prepare(
    `INSERT INTO transaction_items (transaction_id, product_id, qty, unit_price, subtotal, cost_at_sale, created_at)
     VALUES (?,?,?,?,?,?,?)`,
  );
  for (const i of order.items)
    addItem.run(txnId, i.product_id, i.qty, i.unit_price, i.subtotal, cost.get(i.product_id)?.cost ?? 0, ts);
  db.prepare(
    "INSERT INTO payments (transaction_id, method, amount, created_at) VALUES (?,?,?,?)",
  ).run(txnId, method, order.total, ts);
  db.prepare(
    "INSERT INTO sync_log (table_name, record_id, action, payload, created_at) VALUES ('transactions',?,'insert',?,?)",
  ).run(txnId, JSON.stringify({ ref_no: `TXN-${order.ref_no}`, total: order.total }), ts);
  return txnId;
}

function parseFee(value) {
  const fee = typeof value === "string" && !value.trim() ? NaN : Number(value);
  if (value === null || !Number.isFinite(fee) || fee < 0 || fee > 1e9)
    throw new DeliveryError(400, "fee_required", "Укажите стоимость доставки");
  return roundMoney(fee);
}

/**
 * Move an order to `to`. actor: { type: 'staff', id, name, role } or
 * { type: 'customer', id: <delivery_customers.id>, name }.
 * Returns { order, from, stockDeducted }.
 */
export const changeStatus = db.transaction(
  (orderId, to, actor, { delivery_fee, payment_method, reason } = {}) => {
    const order = getOrder(orderId);
    const from = order.status;
    if (!STATUSES.includes(to))
      throw new DeliveryError(400, "invalid_status", "Неизвестный статус");

    if (actor.type === "customer") {
      if (order.customer_id !== actor.id)
        throw new DeliveryError(404, "not_found", "Заказ не найден");
      if (to !== "cancelled" || !customerCanCancel(order))
        throw new DeliveryError(409, "cannot_cancel", "Заказ уже нельзя отменить");
    } else if (!allowedStatuses(order, actor.role).includes(to)) {
      // Tell "your role can't" apart from "nobody can from this status".
      if (allowedStatuses(order, "admin").includes(to))
        throw new DeliveryError(403, "forbidden", "Недостаточно прав");
      throw new DeliveryError(409, "invalid_transition", "Статус заказа уже изменился");
    }

    const ts = now();
    const wasDeducted = RANK[from] >= RANK.confirmed;
    let stockDeducted = false;

    if (to === "cancelled") {
      if (wasDeducted) moveStock(order, +1);
      order.cancel_reason = text(reason, 300) || null;
    } else {
      if (!wasDeducted) {
        order.delivery_fee = parseFee(delivery_fee);
        order.total = roundMoney(order.subtotal + order.delivery_fee);
        assertStock(order);
        moveStock(order, -1);
        stockDeducted = true;
      }
      if (to === "delivered") {
        if (!PAYMENT_METHODS.includes(payment_method))
          throw new DeliveryError(400, "payment_required", "Выберите способ оплаты");
        order.payment_method = payment_method;
        order.transaction_id = createSale(order, actor, payment_method, ts);
      }
    }

    db.prepare(
      `UPDATE delivery_orders SET status=?, delivery_fee=?, total=?, payment_method=?,
         cancel_reason=?, transaction_id=?, updated_at=? WHERE id=?`,
    ).run(
      to, order.delivery_fee, order.total, order.payment_method,
      order.cancel_reason, order.transaction_id, ts, orderId,
    );
    addEvent(orderId, from, to, actor, ts);
    return { order: getOrder(orderId), from, stockDeducted };
  },
);

export function setStaffMessage(orderId, chatId, messageId) {
  db.prepare(
    "UPDATE delivery_orders SET staff_chat_id=?, staff_message_id=? WHERE id=?",
  ).run(String(chatId), messageId, orderId);
}
