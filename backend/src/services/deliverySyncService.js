import { createHash } from "crypto";
import { db } from "../db/connection.js";
import { logAudit } from "./auditService.js";
import { cloudRequest, getCloudConfig } from "./cloudClient.js";
import { sendLowStockAlert, sendOversoldAlert } from "./notificationService.js";
import { broadcastEvent } from "./statusService.js";

// pos-cloud owns delivery orders; this database owns stock and sales. Each
// exchange sends the delivery catalog when it changed and receives order
// events, which are applied here exactly once.
//
// Uses the synchronous `db` handle: db.transaction() can't interleave with
// other requests on the shared connection.

const INTERVAL_MS = 5000;
const status = { connected: false, error: null, last_sync: null };
let timer = null;
let running = null;
let again = false;

export const getDeliverySyncStatus = () => ({ ...status });

export function getDeliveryWarehouseId() {
  const row = db.prepare("SELECT value FROM settings WHERE key='delivery_warehouse_id'").get();
  return parseInt(row?.value, 10) || 1;
}

// ── Catalog ──────────────────────────────────────────────────────

export function buildCatalog() {
  const warehouse_id = getDeliveryWarehouseId();
  const catalog = {
    store_name: db.prepare("SELECT value FROM settings WHERE key='store_name'").get()?.value ?? "",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, // for opening hours
    warehouse_id,
    categories: db.prepare("SELECT id, name, color FROM categories ORDER BY id").all(),
    products: db
      .prepare(
        `SELECT p.id, p.name, p.price, p.unit, p.image_url, p.category_id,
                COALESCE(ws.stock_qty, 0) AS stock_qty
         FROM products p
         LEFT JOIN warehouse_stock ws ON ws.product_id=p.id AND ws.warehouse_id=?
         WHERE p.is_active=1 AND p.delivery_enabled=1
         ORDER BY CASE WHEN p.sort_order > 0 THEN 0 ELSE 1 END, p.sort_order, p.name, p.id`,
      )
      .all(warehouse_id),
    // Who may press buttons in the Telegram staff chat
    staff: db
      .prepare(
        `SELECT id, name, role, telegram_id FROM users
         WHERE is_active=1 AND telegram_id IS NOT NULL ORDER BY id`,
      )
      .all(),
  };
  const hash = createHash("sha256").update(JSON.stringify(catalog)).digest("hex");
  return { ...catalog, hash };
}

// ── Applying order events ────────────────────────────────────────

function moveStock(order, sign, ts) {
  const stmt = db.prepare(
    `INSERT INTO warehouse_stock (warehouse_id, product_id, stock_qty, updated_at)
     VALUES (@wh, @product, @delta, @ts)
     ON CONFLICT (warehouse_id, product_id)
     DO UPDATE SET stock_qty = warehouse_stock.stock_qty + @delta, updated_at=@ts`,
  );
  for (const i of order.items)
    stmt.run({ wh: order.warehouse_id, product: i.product_id, delta: sign * i.qty, ts });
}

/** The POS sale for a delivered order. Stock already left on confirmation. */
function createSale(order, cashierId, ts) {
  const refNo = `TXN-${order.ref_no}`;
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO transactions
         (ref_no, cashier_id, subtotal, delivery_fee, total, payment_method, warehouse_id, client_ref, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      refNo, cashierId, order.subtotal, order.delivery_fee, order.total,
      order.payment_method === "cash" ? "cash" : "card", order.warehouse_id, order.ref_no, ts,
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
  ).run(txnId, order.payment_method, order.total, ts);
  db.prepare(
    "INSERT INTO sync_log (table_name, record_id, action, payload, created_at) VALUES ('transactions',?,'insert',?,?)",
  ).run(txnId, JSON.stringify({ ref_no: refNo, total: order.total }), ts);
  return txnId;
}

/**
 * Stock may go below zero: the cloud has already promised the goods.
 * Returns null if the event was applied before.
 */
const applyEvent = db.transaction((event) => {
  const { order, from_status: from, to_status: to } = event;
  const now = new Date().toISOString();
  const { changes } = db
    .prepare("INSERT OR IGNORE INTO delivery_applied_events (uid, applied_at) VALUES (?,?)")
    .run(event.uid, now);
  if (!changes) return null;

  let stockDeducted = false;
  let transactionId = null;
  if (from === "created" && to !== "cancelled") {
    moveStock(order, -1, now);
    stockDeducted = true;
  } else if (from && from !== "created" && to === "cancelled") {
    moveStock(order, +1, now);
  }
  if (to === "delivered") transactionId = createSale(order, event.actor_id, event.created_at);
  return { stockDeducted, transactionId };
});

async function sendStockAlerts(order) {
  const stmt = db.prepare(
    `SELECT p.*, ws.stock_qty FROM products p
     JOIN warehouse_stock ws ON ws.product_id=p.id AND ws.warehouse_id=?
     WHERE p.id=?`,
  );
  for (const item of order.items) {
    const p = stmt.get(order.warehouse_id, item.product_id);
    if (!p) continue;
    if (p.stock_qty < 0) await sendOversoldAlert(p);
    else if (p.stock_qty <= (p.low_stock_threshold ?? 5)) await sendLowStockAlert(p);
  }
}

async function handleEvent(event) {
  const result = applyEvent(event);
  if (!result) return;
  const { order } = event;
  const isNew = !event.from_status;
  broadcastEvent({ type: "delivery_order", id: order.id, status: event.to_status, is_new: isNew });
  if (isNew) return;
  await logAudit({
    action: "delivery_status",
    actor: {
      id: event.actor_id,
      name: event.actor_name,
      role: event.actor_type === "customer" ? "customer" : event.actor_role,
    },
    target: { type: "delivery_order", id: order.id, name: order.ref_no },
    details: {
      before: event.from_status,
      after: event.to_status,
      delivery_fee: order.delivery_fee,
      total: order.total,
      payment_method: order.payment_method,
      reason: order.cancel_reason,
      transaction_id: result.transactionId,
    },
  }).catch((e) => console.error("[delivery-sync] Audit failed:", e.message));
  if (result.stockDeducted)
    sendStockAlerts(order).catch((e) => console.error("[delivery-sync]", e.message));
}

// ── Exchange ─────────────────────────────────────────────────────

async function exchange() {
  let ack = [];
  let cloudHash; // unknown until the cloud answers
  for (let round = 0; round < 50; round++) {
    const catalog = buildCatalog();
    // An acknowledgement needs the matching stock figures in the same request.
    const send = cloudHash !== undefined && cloudHash !== catalog.hash;
    const res = await cloudRequest(
      "POST",
      "/api/delivery/pos/sync",
      { ack, ...(send && { catalog }) },
      { timeout: 15000 },
    );
    cloudHash = res.catalog_hash;

    ack = [];
    const failed = new Set();
    for (const event of res.events) {
      // Later changes of an order make no sense without the earlier one.
      if (failed.has(event.order.id)) continue;
      try {
        await handleEvent(event);
        ack.push(event.uid);
      } catch (e) {
        failed.add(event.order.id);
        console.error(`[delivery-sync] ${event.order.ref_no} not applied:`, e.message);
      }
    }
    status.error = failed.size ? `Не удалось провести заказов: ${failed.size}` : null;
    if (!ack.length && cloudHash === buildCatalog().hash) return;
  }
}

/** Exchange now. Calls during an exchange share one more run after it. */
export function syncDelivery() {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await exchange();
      } while (again);
      status.connected = true;
      status.last_sync = new Date().toISOString();
    } catch (e) {
      if (status.connected || status.error !== e.message)
        console.error("[delivery-sync]", e.message);
      status.connected = false;
      status.error = e.message;
    } finally {
      running = null;
    }
  })();
  return running;
}

export function startDeliverySync() {
  stopDeliverySync();
  const tick = () => {
    if (getCloudConfig().url && !running) syncDelivery();
  };
  tick();
  timer = setInterval(tick, INTERVAL_MS);
}

export function stopDeliverySync() {
  clearInterval(timer);
  timer = null;
}
