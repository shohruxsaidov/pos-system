import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Must be set before the database module is loaded.
const dir = mkdtempSync(join(tmpdir(), "pos-delivery-"));
process.env.DB_PATH = join(dir, "test.db");

const { db } = await import("../src/db/connection.js");
const { runMigrations } = await import("../src/db/migrate.js");
const { isOpen } = await import("../src/services/deliveryService.js");
const bot = await import("../src/services/deliveryBotService.js");
const { default: deliveryRoutes } = await import("../src/routes/delivery.js");
const { default: settingsRoutes } = await import("../src/routes/settings.js");
const { default: transactionRoutes } = await import("../src/routes/transactions.js");
const { default: Fastify } = await import("fastify");
const { default: jwt } = await import("@fastify/jwt");

const TOKEN = "123456:" + "A".repeat(35);
const STAFF_CHAT = "-100500";
const realFetch = globalThis.fetch;
let app, users, sent;

before(async () => {
  await runMigrations();
  globalThis.fetch = async (url, opts) => {
    const method = String(url).split("/").pop();
    sent.push({ method, body: JSON.parse(opts.body) });
    return { json: async () => ({ ok: true, result: { message_id: 77 } }) };
  };
  app = Fastify();
  await app.register(jwt, { secret: "test" });
  app.decorate("authenticate", async (req, reply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: "Unauthorized" });
    }
  });
  await app.register(deliveryRoutes);
  await app.register(settingsRoutes);
  await app.register(transactionRoutes);
  users = Object.fromEntries(
    db.prepare("SELECT id, name, role FROM users").all().map((u) => [u.role, u]),
  );
});

after(async () => {
  globalThis.fetch = realFetch;
  await app.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const setting = (k, v) =>
  db.prepare("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k, v);

beforeEach(() => {
  sent = [];
  db.exec(`
    DELETE FROM delivery_orders; DELETE FROM delivery_customers;
    DELETE FROM payments; DELETE FROM transaction_items; DELETE FROM transactions;
    DELETE FROM warehouse_stock; DELETE FROM products; DELETE FROM sync_log;
    UPDATE users SET telegram_id=NULL;
    INSERT INTO products (id,name,price,cost,unit,delivery_enabled) VALUES
      (1,'Rice',10000,7000,'шт',1),(2,'Tea',2500.5,1000,'шт',1),(3,'Hidden',1,1,'шт',0);
    INSERT INTO warehouse_stock (warehouse_id,product_id,stock_qty) VALUES (1,1,10),(1,2,3.7),(1,3,5);
  `);
  setting("delivery_enabled", "true");
  setting("delivery_bot_token", TOKEN);
  setting("delivery_staff_chat_id", STAFF_CHAT);
  setting("delivery_open_time", "00:00");
  setting("delivery_close_time", "00:00");
});

function initData({ id = 42, token = TOKEN, age = 0 } = {}) {
  const p = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000) - age),
    query_id: "q",
    user: JSON.stringify({ id, first_name: "Ali", language_code: "ru" }),
  });
  const check = [...p].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  p.set("hash", createHmac("sha256", secret).update(check).digest("hex"));
  return p.toString();
}

const asCustomer = (method, url, payload, opts) =>
  app.inject({ method, url: `/api/delivery/app${url}`, payload, headers: { authorization: `tma ${initData(opts)}` } });
const asStaff = (role, method, url, payload) =>
  app.inject({ method, url, payload, headers: { authorization: `Bearer ${app.jwt.sign(users[role])}` } });
const setStatus = (role, id, status, extra = {}) =>
  asStaff(role, "POST", `/api/delivery/orders/${id}/status`, { status, ...extra });
const stock = (id) =>
  db.prepare("SELECT stock_qty FROM warehouse_stock WHERE product_id=? AND warehouse_id=1").get(id).stock_qty;
const settle = () => new Promise((r) => setTimeout(r, 20));

async function sharePhone(id = 42) {
  await bot.handleMessage({
    from: { id, first_name: "Ali", language_code: "ru" },
    chat: { id, type: "private" },
    contact: { user_id: id, phone_number: "998901234567" },
  });
}

const basket = { address: "[12] Navoi street", lat: 41.3, lng: 69.2, items: [{ product_id: 1, qty: 2 }, { product_id: 2, qty: 1 }] };
async function newOrder(extra = {}, opts = {}) {
  await sharePhone(opts.id);
  const res = await asCustomer("POST", "/orders", { client_ref: crypto.randomUUID(), ...basket, ...extra }, opts);
  await settle();
  return res;
}

test("launch data must be signed, recent and for this bot", async () => {
  assert.equal((await asCustomer("GET", "/me")).statusCode, 200);
  assert.equal((await asCustomer("GET", "/me", undefined, { token: "1:other" })).statusCode, 401);
  assert.equal((await asCustomer("GET", "/me", undefined, { age: 90000 })).statusCode, 401);
  assert.equal((await app.inject({ url: "/api/delivery/app/me" })).statusCode, 401);
});

test("catalog lists only delivery products with whole available units", async () => {
  const { products } = (await asCustomer("GET", "/catalog")).json();
  assert.deepEqual(products.map((p) => [p.id, p.available]), [[1, 10], [2, 3]]);
  assert.ok(!("cost" in products[0]));
});

test("an order needs a phone, an address, stock and opening hours", async () => {
  const body = { client_ref: "a", ...basket };
  assert.equal((await asCustomer("POST", "/orders", body)).json().code, "phone_required");
  assert.equal((await newOrder({ address: " " })).json().code, "address_required");
  assert.equal((await newOrder({ items: [] })).json().code, "empty_basket");
  assert.equal((await newOrder({ items: [{ product_id: 1, qty: 1.5 }] })).json().code, "invalid_items");
  assert.equal((await newOrder({ items: [{ product_id: 3, qty: 1 }] })).json().code, "out_of_stock");
  const short = (await newOrder({ items: [{ product_id: 2, qty: 4 }] })).json();
  assert.deepEqual([short.code, short.details[0].available], ["out_of_stock", 3]);
  assert.equal((await newOrder({ expected_subtotal: 5 })).json().code, "price_changed");
  setting("delivery_enabled", "false");
  assert.equal((await newOrder()).json().code, "closed");
});

test("someone else's contact is not accepted", async () => {
  await bot.handleMessage({
    from: { id: 42, first_name: "Ali" }, chat: { id: 42, type: "private" },
    contact: { user_id: 43, phone_number: "998900000000" },
  });
  assert.equal((await asCustomer("GET", "/me")).json().customer.phone, null);
});

test("creating keeps stock, ignores client prices and is idempotent", async () => {
  const first = await newOrder({ client_ref: "same", items: [{ product_id: 1, qty: 2, price: 1 }] });
  assert.equal(first.statusCode, 201);
  assert.equal(first.json().subtotal, 20000);
  assert.equal(stock(1), 10);
  const retry = await newOrder({ client_ref: "same" });
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json().id, first.json().id);
  assert.equal((await newOrder()).json().address, "[12] Navoi street");
});

test("stock drops once on confirm and the sale is created on delivery", async () => {
  const { id, ref_no } = (await newOrder()).json();
  assert.equal((await setStatus("manager", id, "confirmed")).json().code, "fee_required");
  assert.equal(stock(1), 10);
  const confirmed = (await setStatus("manager", id, "confirmed", { delivery_fee: 15000 })).json();
  assert.equal(confirmed.total, 37500.5);
  assert.deepEqual([stock(1), stock(2)], [8, 2.7]);
  await setStatus("warehouse", id, "packed");
  await setStatus("warehouse", id, "delivering");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions").get().n, 0);
  assert.equal((await setStatus("warehouse", id, "delivered")).json().code, "payment_required");
  const done = (await setStatus("warehouse", id, "delivered", { payment_method: "humo" })).json();
  assert.deepEqual(done.allowed_statuses, []);

  assert.deepEqual([stock(1), stock(2)], [8, 2.7]);
  const txn = db.prepare("SELECT * FROM transactions").get();
  assert.equal(txn.id, done.transaction_id);
  assert.deepEqual(
    [txn.ref_no, txn.subtotal, txn.delivery_fee, txn.total, txn.payment_method, txn.cashier_id],
    [`TXN-${ref_no}`, 22500.5, 15000, 37500.5, "card", users.warehouse.id],
  );
  const pay = db.prepare("SELECT method, amount FROM payments").get();
  assert.deepEqual([pay.method, pay.amount], ["humo", 37500.5]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM transaction_items").get().n, 2);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sync_log WHERE table_name='transactions'").get().n, 1);
  assert.equal((await setStatus("admin", id, "cancelled")).statusCode, 409);

  // Voiding the sale uses the ordinary POS path and restocks.
  await asStaff("admin", "POST", `/api/transactions/${txn.id}/void`, {});
  assert.equal(stock(1), 10);
});

test("skipping steps still deducts stock and needs the fee", async () => {
  const { id } = (await newOrder()).json();
  assert.equal((await setStatus("admin", id, "delivering")).json().code, "fee_required");
  assert.equal((await setStatus("admin", id, "delivering", { delivery_fee: 0 })).statusCode, 200);
  assert.equal(stock(1), 8);
  assert.equal((await setStatus("admin", id, "packed")).statusCode, 409);
});

test("a failed confirmation changes nothing", async () => {
  const { id } = (await newOrder()).json();
  db.exec("UPDATE warehouse_stock SET stock_qty=0 WHERE product_id=2");
  assert.equal((await setStatus("admin", id, "confirmed", { delivery_fee: 1 })).json().code, "out_of_stock");
  assert.equal(stock(1), 10);
  assert.equal(db.prepare("SELECT status FROM delivery_orders WHERE id=?").get(id).status, "created");
});

test("cancelling returns stock only if it was deducted", async () => {
  const a = (await newOrder()).json();
  await setStatus("admin", a.id, "cancelled");
  assert.equal(stock(1), 10);
  const b = (await newOrder()).json();
  await setStatus("admin", b.id, "packed", { delivery_fee: 0 });
  assert.equal(stock(1), 8);
  await setStatus("admin", b.id, "cancelled", { reason: "x" });
  assert.equal(stock(1), 10);
  assert.equal((await setStatus("admin", b.id, "cancelled")).statusCode, 409);
  assert.equal(stock(1), 10);
});

test("a customer can cancel their own order until it is packed", async () => {
  const { id } = (await newOrder()).json();
  assert.equal((await asCustomer("POST", `/orders/${id}/cancel`, {}, { id: 99 })).statusCode, 404);
  await setStatus("admin", id, "confirmed", { delivery_fee: 0 });
  const res = await asCustomer("POST", `/orders/${id}/cancel`, {});
  assert.equal(res.json().status, "cancelled");
  assert.equal(stock(1), 10);
  const other = (await newOrder()).json();
  await setStatus("admin", other.id, "packed", { delivery_fee: 0 });
  assert.equal((await asCustomer("POST", `/orders/${other.id}/cancel`, {})).json().code, "cannot_cancel");
});

test("roles limit staff actions", async () => {
  const { id } = (await newOrder()).json();
  assert.equal((await asStaff("cashier", "GET", "/api/delivery/orders")).statusCode, 403);
  assert.equal((await setStatus("warehouse", id, "confirmed", { delivery_fee: 0 })).statusCode, 403);
  assert.equal((await setStatus("warehouse", id, "packed", { delivery_fee: 0 })).statusCode, 403);
  await setStatus("manager", id, "confirmed", { delivery_fee: 0 });
  assert.equal((await setStatus("warehouse", id, "cancelled")).statusCode, 403);
  assert.equal((await setStatus("warehouse", id, "packed")).statusCode, 200);
  assert.equal((await asStaff("warehouse", "GET", "/api/delivery/settings")).statusCode, 403);
});

test("the bot token never leaves through settings", async () => {
  for (const url of ["/api/settings", "/api/delivery/settings"]) {
    const res = await asStaff("admin", "GET", url);
    assert.equal(res.statusCode, 200);
    assert.ok(!res.body.includes(TOKEN));
  }
  await asStaff("warehouse", "PUT", "/api/settings", { delivery_staff_chat_id: "1", store_name: "S" });
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='delivery_staff_chat_id'").get().value, STAFF_CHAT);
});

test("staff chat: linked user confirms with a fee, then takes payment", async () => {
  const { id, ref_no } = (await newOrder()).json();
  const post = sent.find((s) => s.method === "sendMessage" && s.body.chat_id === STAFF_CHAT);
  assert.match(post.body.text, new RegExp(ref_no));
  const press = (action, from = 7) =>
    bot.handleCallback({ id: "c", data: `d:${id}:${action}`, from: { id: from }, message: { message_id: 77, chat: { id: Number(STAFF_CHAT) } } });
  const status = () => db.prepare("SELECT status FROM delivery_orders WHERE id=?").get(id).status;

  await press("confirmed");
  assert.match(sent.at(-1).body.text, /не привязан/);
  db.prepare("UPDATE users SET telegram_id='7' WHERE id=?").run(users.manager.id);
  db.prepare("UPDATE users SET telegram_id='8' WHERE id=?").run(users.warehouse.id);
  await press("confirmed", 8);
  assert.match(sent.at(-1).body.text, /Недостаточно прав/);

  await press("confirmed");
  const prompt = sent.findLast((s) => s.method === "sendMessage").body.text;
  assert.equal(status(), "created");
  const reply = (text, extra = {}) =>
    bot.handleMessage({
      message_id: 5, text, from: { id: 7 }, chat: { id: Number(STAFF_CHAT), type: "supergroup" },
      reply_to_message: { from: { id: null }, text: prompt }, ...extra,
    });
  await reply("abc");
  assert.equal(status(), "created");
  await reply("15 000", { reply_to_message: { from: { id: 555 }, text: prompt } });
  assert.equal(status(), "created", "a prompt faked by another account is ignored");
  await reply("15 000");
  assert.equal(status(), "confirmed");
  await reply("99");
  assert.equal(db.prepare("SELECT delivery_fee f FROM delivery_orders WHERE id=?").get(id).f, 15000);

  await press("delivered", 8);
  assert.equal(status(), "confirmed", "payment must be picked first");
  await press("pay-cash", 8);
  assert.equal(status(), "delivered");
  await press("pay-cash", 8);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions").get().n, 1);
});

test("opening hours", () => {
  const at = (h, m = 0) => new Date(2026, 0, 1, h, m);
  const s = (open_time, close_time) => ({ enabled: true, open_time, close_time });
  assert.equal(isOpen(s("09:00", "21:00"), at(8, 59)), false);
  assert.equal(isOpen(s("09:00", "21:00"), at(9)), true);
  assert.equal(isOpen(s("09:00", "21:00"), at(21)), false);
  assert.equal(isOpen(s("18:00", "02:00"), at(1)), true);
  assert.equal(isOpen(s("18:00", "02:00"), at(12)), false);
  assert.equal(isOpen({ ...s("00:00", "00:00"), enabled: false }, at(12)), false);
});
