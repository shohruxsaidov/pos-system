import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

// Needs a real, disposable PostgreSQL database: its delivery tables are wiped.
//   TEST_DATABASE_URL=postgresql://localhost/pos_cloud_test pnpm test
if (!process.env.TEST_DATABASE_URL) throw new Error("Set TEST_DATABASE_URL to an empty test database");
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.API_KEY = "pos-key";

const { pool } = await import("../src/db/connection.js");
const { runMigrations } = await import("../src/db/migrate.js");
const { isOpen, syncWithPos } = await import("../src/services/deliveryService.js");
const bot = await import("../src/services/deliveryBotService.js");
const { default: deliveryRoutes } = await import("../src/routes/delivery.js");
const { default: courierRoutes } = await import("../src/routes/couriers.js");
const { default: Fastify } = await import("fastify");

const TOKEN = "123456:" + "A".repeat(35);
const STAFF_CHAT = "-100500";
const users = {
  admin: { id: 1, name: "Admin", role: "admin" },
  manager: { id: 2, name: "Manager", role: "manager" },
  cashier: { id: 3, name: "Cashier", role: "cashier" },
  warehouse: { id: 4, name: "Warehouse", role: "warehouse" },
};
const realFetch = globalThis.fetch;
let app, sent;

before(async () => {
  await runMigrations();
  await runMigrations(); // a restart changes nothing
  globalThis.fetch = async (url, opts) => {
    const method = String(url).split("/").pop();
    sent.push({ method, body: JSON.parse(opts.body) });
    return { json: async () => ({ ok: true, result: { message_id: 77 } }) };
  };
  app = Fastify();
  await app.register(deliveryRoutes);
  await app.register(courierRoutes);
});

after(async () => {
  globalThis.fetch = realFetch;
  await app.close();
  await pool.end();
});

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const setting = (k, v) =>
  pool.query("INSERT INTO delivery_settings VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [k, v]);

const catalog = (stock = {}) => ({
  hash: JSON.stringify(stock), store_name: "Shop", timezone: "Asia/Tashkent", warehouse_id: 1,
  categories: [{ id: 1, name: "Food", color: null }, { id: 2, name: "Unused", color: null }],
  products: [
    { id: 1, name: "Rice", price: 10000, unit: "шт", category_id: 1, stock_qty: stock[1] ?? 10 },
    { id: 2, name: "Tea", price: 2500.5, unit: "шт", category_id: 1, stock_qty: stock[2] ?? 3.7 },
  ],
  staff: [{ ...users.manager, telegram_id: "7" }, { ...users.warehouse, telegram_id: "8" }],
});

beforeEach(async () => {
  sent = [];
  await pool.query("TRUNCATE delivery_settings, delivery_customers, delivery_orders, delivery_couriers CASCADE");
  await syncWithPos({ catalog: catalog() });
  await setting("enabled", "true");
  await setting("bot_token", TOKEN);
  await setting("staff_chat_id", STAFF_CHAT);
  await setting("open_time", "00:00");
  await setting("close_time", "00:00");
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
const asPos = (method, url, payload, key = "pos-key") =>
  app.inject({ method, url: `/api/delivery/pos${url}`, payload, headers: { "x-api-key": key } });
const setStatus = (role, id, status, extra = {}) =>
  asPos("POST", `/orders/${id}/status`, { status, actor: users[role], ...extra });
const statusOf = async (id) => (await one("SELECT status FROM delivery_orders WHERE id=$1", [id])).status;
/** What customers can still buy. */
const stock = async (id) =>
  (await one("SELECT qty FROM delivery_product_stock WHERE id=$1", [id])).qty;
const settle = () => new Promise((r) => setTimeout(r, 50));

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
  await setting("enabled", "false");
  assert.equal((await newOrder()).json().code, "closed");
});

test("someone else's contact is not accepted", async () => {
  await bot.handleMessage({
    from: { id: 42, first_name: "Ali" }, chat: { id: 42, type: "private" },
    contact: { user_id: 43, phone_number: "998900000000" },
  });
  assert.equal((await asCustomer("GET", "/me")).json().customer.phone, null);
});

test("someone whose private chat is the staff chat can still be a customer", async () => {
  await setting("staff_chat_id", "42");
  await sharePhone(42);
  assert.equal((await asCustomer("GET", "/me")).json().customer.phone, "+998901234567");
});

test("creating keeps stock, ignores client prices and is idempotent", async () => {
  const first = await newOrder({ client_ref: "same", items: [{ product_id: 1, qty: 2, price: 1 }] });
  assert.equal(first.statusCode, 201);
  assert.equal(first.json().subtotal, 20000);
  assert.equal(await stock(1), 10);
  const retry = await newOrder({ client_ref: "same" });
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json().id, first.json().id);
  assert.equal((await newOrder()).json().address, "[12] Navoi street");
});

test("stock is reserved once on confirm; delivery needs a payment method", async () => {
  const { id } = (await newOrder()).json();
  assert.equal((await setStatus("manager", id, "confirmed")).json().code, "fee_required");
  assert.equal(await stock(1), 10);
  const confirmed = (await setStatus("manager", id, "confirmed", { delivery_fee: 15000 })).json();
  assert.equal(confirmed.total, 37500.5);
  assert.deepEqual([await stock(1), await stock(2)], [8, 2.7]);
  await setStatus("warehouse", id, "packed");
  await setStatus("warehouse", id, "delivering");
  assert.equal((await setStatus("warehouse", id, "delivered")).json().code, "payment_required");
  const done = (await setStatus("warehouse", id, "delivered", { payment_method: "humo" })).json();
  assert.deepEqual([done.payment_method, done.allowed_statuses], ["humo", []]);
  assert.deepEqual([await stock(1), await stock(2)], [8, 2.7]);
  assert.equal((await setStatus("admin", id, "cancelled")).statusCode, 409);
});

test("the POS receives each change until it acknowledges it", async () => {
  const { id } = (await newOrder()).json();
  await setStatus("manager", id, "confirmed", { delivery_fee: 5 });
  const { events } = (await asPos("POST", "/sync", {})).json();
  assert.deepEqual(events.map((e) => [e.from_status, e.to_status, e.actor_id, e.actor_role]), [
    [null, "created", null, null], ["created", "confirmed", 2, "manager"],
  ]);
  assert.deepEqual(events[1].order.items.map((i) => [i.product_id, i.qty]), [[1, 2], [2, 1]]);
  assert.equal((await asPos("POST", "/sync", {})).json().events.length, 2);

  // The new figures already include the order, so it isn't counted twice.
  const res = (await asPos("POST", "/sync", {
    ack: events.map((e) => e.uid), catalog: catalog({ 1: 8, 2: 2.7 }),
  })).json();
  assert.deepEqual([res.events.length, res.catalog_hash], [0, catalog({ 1: 8, 2: 2.7 }).hash]);
  assert.deepEqual([await stock(1), await stock(2)], [8, 2.7]);

  await setStatus("manager", id, "cancelled");
  assert.equal(await stock(1), 10, "returned goods are for sale before the POS syncs");
});

test("two orders can't be confirmed against the same goods", async () => {
  const items = [{ product_id: 1, qty: 7 }];
  const a = (await newOrder({ items })).json();
  const b = (await newOrder({ items })).json();
  const res = await Promise.all([a, b].map((o) => setStatus("admin", o.id, "confirmed", { delivery_fee: 0 })));
  assert.deepEqual(res.map((r) => r.statusCode).sort(), [200, 409]);
  assert.equal(await stock(1), 3);
});

test("a double tap creates one order", async () => {
  await sharePhone();
  const body = { client_ref: "tap", ...basket };
  const res = await Promise.all([1, 2, 3].map(() => asCustomer("POST", "/orders", body)));
  await settle();
  assert.deepEqual(res.map((r) => r.statusCode).sort(), [200, 200, 201]);
  assert.equal(new Set(res.map((r) => r.json().id)).size, 1);
});

test("POS routes need the API key", async () => {
  for (const [method, url] of [["GET", "/orders"], ["GET", "/settings"], ["PUT", "/settings"], ["POST", "/sync"]])
    assert.equal((await asPos(method, url, method === "GET" ? undefined : {}, "wrong")).statusCode, 401);
});

test("orders can be listed, searched and opened", async () => {
  const { id, ref_no } = (await newOrder()).json();
  const list = (await asPos("GET", `/orders?role=manager&status=active&search=${ref_no}`)).json();
  assert.deepEqual([list.total, list.counts, list.data[0].item_count], [1, { created: 1 }, 2]);
  assert.ok(list.data[0].allowed_statuses.includes("confirmed"));
  assert.equal((await asPos("GET", "/orders?search=%25%25")).json().total, 0);
  assert.equal((await asPos("GET", `/orders/${id}?role=warehouse`)).json().events.length, 1);
  for (const bad of ["abc", "0", "99999999999"])
    assert.equal((await asPos("GET", `/orders/${bad}`)).statusCode, 404);
});

test("skipping steps still deducts stock and needs the fee", async () => {
  const { id } = (await newOrder()).json();
  assert.equal((await setStatus("admin", id, "delivering")).json().code, "fee_required");
  assert.equal((await setStatus("admin", id, "delivering", { delivery_fee: 0 })).statusCode, 200);
  assert.equal(await stock(1), 8);
  assert.equal((await setStatus("admin", id, "packed")).statusCode, 409);
});

test("a failed confirmation changes nothing", async () => {
  const { id } = (await newOrder()).json();
  await syncWithPos({ catalog: catalog({ 2: 0 }) });
  assert.equal((await setStatus("admin", id, "confirmed", { delivery_fee: 1 })).json().code, "out_of_stock");
  assert.equal(await stock(1), 10);
  assert.equal(await statusOf(id), "created");
});

test("cancelling returns stock only if it was deducted", async () => {
  const a = (await newOrder()).json();
  await setStatus("admin", a.id, "cancelled");
  assert.equal(await stock(1), 10);
  const b = (await newOrder()).json();
  await setStatus("admin", b.id, "packed", { delivery_fee: 0 });
  assert.equal(await stock(1), 8);
  await setStatus("admin", b.id, "cancelled", { reason: "x" });
  assert.equal(await stock(1), 10);
  assert.equal((await setStatus("admin", b.id, "cancelled")).statusCode, 409);
  assert.equal(await stock(1), 10);
});

test("a customer can cancel their own order until it is packed", async () => {
  const { id } = (await newOrder()).json();
  assert.equal((await asCustomer("POST", `/orders/${id}/cancel`, {}, { id: 99 })).statusCode, 404);
  await setStatus("admin", id, "confirmed", { delivery_fee: 0 });
  const res = await asCustomer("POST", `/orders/${id}/cancel`, {});
  assert.equal(res.json().status, "cancelled");
  assert.equal(await stock(1), 10);
  const other = (await newOrder()).json();
  await setStatus("admin", other.id, "packed", { delivery_fee: 0 });
  assert.equal((await asCustomer("POST", `/orders/${other.id}/cancel`, {})).json().code, "cannot_cancel");
});

test("roles limit staff actions", async () => {
  const { id } = (await newOrder()).json();
  assert.equal((await setStatus("cashier", id, "confirmed", { delivery_fee: 0 })).statusCode, 403);
  assert.equal((await setStatus("warehouse", id, "confirmed", { delivery_fee: 0 })).statusCode, 403);
  assert.equal((await setStatus("warehouse", id, "packed", { delivery_fee: 0 })).statusCode, 403);
  await setStatus("manager", id, "confirmed", { delivery_fee: 0 });
  assert.equal((await setStatus("warehouse", id, "cancelled")).statusCode, 403);
  assert.equal((await setStatus("warehouse", id, "packed")).statusCode, 200);
});

test("settings are validated and never return the bot token", async () => {
  const put = (body) => asPos("PUT", "/settings", body);
  assert.equal((await put({ open_time: "9" })).statusCode, 400);
  assert.equal((await put({ app_url: "http://x" })).statusCode, 400);
  assert.equal((await put({ bot_token: "x" })).statusCode, 400);
  const res = await put({ enabled: false, open_time: "10:00", bot_token: "" });
  assert.deepEqual([res.json().open_time, res.json().bot_token_set], ["10:00", true]);
  assert.ok(!res.body.includes(TOKEN));
});

test("staff chat: linked user confirms with a fee, then takes payment", async () => {
  const { id, ref_no } = (await newOrder()).json();
  const post = sent.find((s) => s.method === "sendMessage" && s.body.chat_id === STAFF_CHAT);
  assert.match(post.body.text, new RegExp(ref_no));
  const press = (action, from = 7) =>
    bot.handleCallback({ id: "c", data: `d:${id}:${action}`, from: { id: from }, message: { message_id: 77, chat: { id: Number(STAFF_CHAT) } } });
  const status = () => statusOf(id);

  await press("confirmed", 99);
  assert.match(sent.at(-1).body.text, /не привязан/);
  await press("confirmed", 8);
  assert.match(sent.at(-1).body.text, /Недостаточно прав/);

  await press("confirmed");
  const prompt = sent.findLast((s) => s.method === "sendMessage").body.text;
  assert.equal(await status(), "created");
  const reply = (text, extra = {}) =>
    bot.handleMessage({
      message_id: 5, text, from: { id: 7 }, chat: { id: Number(STAFF_CHAT), type: "supergroup" },
      reply_to_message: { from: { id: null }, text: prompt }, ...extra,
    });
  await reply("abc");
  assert.equal(await status(), "created");
  await reply("15 000", { reply_to_message: { from: { id: 555 }, text: prompt } });
  assert.equal(await status(), "created", "a prompt faked by another account is ignored");
  await reply("15 000");
  assert.equal(await status(), "confirmed");
  await reply("99");
  assert.equal((await one("SELECT delivery_fee f FROM delivery_orders WHERE id=$1", [id])).f, 15000);

  await press("delivered", 8);
  assert.equal(await status(), "confirmed", "payment must be picked first");
  await press("pay-cash", 8);
  assert.equal(await status(), "delivered");
  await press("pay-cash", 8);
  assert.equal((await one("SELECT COUNT(*)::int n FROM delivery_order_events WHERE to_status='delivered'")).n, 1);
});

test("opening hours", () => {
  const at = (h, m = 0) => new Date(Date.UTC(2026, 0, 1, h - 5, m)) ; // Tashkent is UTC+5
  const s = (open_time, close_time) => ({ enabled: true, timezone: "Asia/Tashkent", open_time, close_time });
  assert.equal(isOpen(s("09:00", "21:00"), at(8, 59)), false);
  assert.equal(isOpen(s("09:00", "21:00"), at(9)), true);
  assert.equal(isOpen(s("09:00", "21:00"), at(21)), false);
  assert.equal(isOpen(s("18:00", "02:00"), at(1)), true);
  assert.equal(isOpen(s("18:00", "02:00"), at(12)), false);
  assert.equal(isOpen({ ...s("00:00", "00:00"), enabled: false }, at(12)), false);
});

// ── Couriers ─────────────────────────────────────────────────────

const asCourier = (token, method, url, payload) =>
  app.inject({ method, url: `/api/delivery/courier${url}`, payload, headers: { authorization: `Bearer ${token}` } });

async function newCourier(name = "Bek") {
  const { id } = (await asPos("POST", "/couriers", { name, phone: "90 123-45-67" })).json();
  const { code } = (await asPos("POST", `/couriers/${id}/login-code`)).json();
  const res = (await asCourier("", "POST", "/login", { code })).json();
  return { id, code, token: res.token, res };
}
async function packedOrder() {
  const { id } = (await newOrder()).json();
  await setStatus("admin", id, "packed", { delivery_fee: 15000 });
  return id;
}

test("a courier signs in once per code, on one phone, until switched off", async () => {
  const c = await newCourier();
  assert.deepEqual(c.res.courier, { id: c.id, name: "Bek" });
  assert.equal(c.res.store_name, "Shop");
  assert.equal((await asCourier("", "POST", "/login", { code: c.code })).json().code, "invalid_code");
  assert.equal((await asCourier("", "POST", "/login", {})).statusCode, 400);
  assert.equal((await asCourier(c.token, "GET", "/me")).statusCode, 200);

  const next = (await asPos("POST", `/couriers/${c.id}/login-code`)).json().code;
  assert.equal((await asCourier(c.token, "GET", "/me")).statusCode, 200, "a code alone changes nothing");
  const typed = `${next.slice(0, 5).toLowerCase()}-${next.slice(5)}`;
  const { token } = (await asCourier("", "POST", "/login", { code: typed })).json();
  assert.equal((await asCourier(c.token, "GET", "/me")).statusCode, 401, "the old phone is signed out");

  const list = (await asPos("GET", "/couriers")).json();
  assert.deepEqual([list[0].phone, list[0].signed_in, list[0].active_orders], ["+998901234567", true, 0]);
  assert.ok(!JSON.stringify(list).includes("hash"));
  const unused = (await asPos("POST", `/couriers/${c.id}/login-code`)).json().code;
  await asPos("PUT", `/couriers/${c.id}`, { is_active: false });
  assert.equal((await asCourier(token, "GET", "/me")).statusCode, 401);
  await asPos("PUT", `/couriers/${c.id}`, { is_active: true });
  assert.equal((await asCourier(token, "GET", "/me")).statusCode, 401, "switching on again needs a new code");
  assert.equal((await asCourier("", "POST", "/login", { code: unused })).statusCode, 400);
  await asPos("POST", `/couriers/${c.id}/login-code`);
  await pool.query("UPDATE delivery_couriers SET login_code_expires = NOW() - interval '1 minute', login_code_hash = encode(sha256('OLD'),'hex')");
  assert.equal((await asCourier("", "POST", "/login", { code: "OLD" })).statusCode, 400);
});

test("courier routes need the right key or token", async () => {
  for (const url of ["/me", "/orders", "/today"]) assert.equal((await asCourier("x", "GET", url)).statusCode, 401);
  assert.equal((await asPos("GET", "/couriers", undefined, "wrong")).statusCode, 401);
  assert.equal((await asPos("PUT", "/orders/1/courier", {}, "wrong")).statusCode, 401);
});

test("only packed orders are offered, without the customer's contacts", async () => {
  const { token } = await newCourier();
  await newOrder();
  const id = await packedOrder();
  const { available, mine } = (await asCourier(token, "GET", "/orders")).json();
  assert.deepEqual([available.map((o) => o.id), mine], [[id], []]);
  assert.equal(available[0].item_count, 2);
  assert.ok(!("phone" in available[0]) && !("customer_name" in available[0]));
});

test("one courier gets the order, delivers it and sees the day's money", async () => {
  const [a, b] = [await newCourier("A"), await newCourier("B")];
  const id = await packedOrder();
  const res = await Promise.all([a, b].map((c) => asCourier(c.token, "POST", `/orders/${id}/take`)));
  assert.deepEqual(res.map((r) => r.statusCode).sort(), [200, 409]);
  const [me, other] = res[0].statusCode === 200 ? [a, b] : [b, a];
  const go = (c, status, extra) => asCourier(c.token, "POST", `/orders/${id}/status`, { status, ...extra });

  assert.equal((await asCourier(me.token, "POST", `/orders/${id}/take`)).statusCode, 200);
  assert.equal((await asCourier(me.token, "GET", "/orders")).json().mine[0].phone, "+998901234567");
  assert.equal((await go(other, "delivering")).statusCode, 404);
  assert.equal((await go(me, "delivered", { payment_method: "cash" })).statusCode, 403, "no skipping steps");
  assert.equal((await go(me, "cancelled")).statusCode, 403);
  sent = [];
  assert.equal((await go(me, "delivering")).statusCode, 200);
  assert.equal((await go(me, "delivering")).statusCode, 200, "repeating is harmless");
  await settle();
  assert.equal(sent.filter((s) => s.method === "sendMessage").length, 1, "the customer hears once");
  assert.match(sent.find((s) => s.method === "editMessageText").body.text, /Курьер: [AB]/);
  assert.equal((await asCourier(me.token, "POST", `/orders/${id}/release`)).json().code, "cannot_release");
  assert.equal((await go(me, "delivered")).json().code, "payment_required");
  assert.equal((await go(me, "delivered", { payment_method: "cash" })).json().status, "delivered");

  const day = (await asCourier(me.token, "GET", "/today")).json();
  assert.deepEqual([day.count, day.total, day.fees, day.by_method], [1, 37500.5, 15000, { cash: 37500.5, uzcard: 0, humo: 0 }]);
  assert.equal((await asCourier(other.token, "GET", "/today")).json().count, 0);
  // The POS must not mistake a courier's id for one of its users.
  const last = (await asPos("POST", "/sync", {})).json().events.at(-1);
  assert.deepEqual([last.to_status, last.actor_type, last.actor_id, last.actor_role], ["delivered", "courier", null, "courier"]);
});

test("a taken order can be given back or handed over by a manager", async () => {
  const [a, b] = [await newCourier("A"), await newCourier("B")];
  const id = await packedOrder();
  const assign = (courier_id) => asPos("PUT", `/orders/${id}/courier`, { courier_id });
  await asCourier(a.token, "POST", `/orders/${id}/take`);
  assert.equal((await asCourier(b.token, "POST", `/orders/${id}/release`)).statusCode, 404);
  await asCourier(a.token, "POST", `/orders/${id}/release`);
  assert.equal((await asCourier(b.token, "GET", "/orders")).json().available.length, 1);

  assert.equal((await assign(a.id)).json().courier_name, "A");
  assert.equal((await asPos("GET", `/orders?search=901234567`)).json().data[0].courier_name, "A");
  await asCourier(a.token, "POST", `/orders/${id}/status`, { status: "delivering" });
  assert.equal((await assign(null)).statusCode, 409);
  assert.equal((await assign(9999)).statusCode, 400);
  assert.equal((await assign(b.id)).statusCode, 200);
  assert.equal((await asCourier(a.token, "POST", `/orders/${id}/status`, { status: "delivered", payment_method: "cash" })).statusCode, 404);
  assert.equal((await asCourier(b.token, "GET", "/orders")).json().mine[0].status, "delivering");
  await setStatus("admin", id, "cancelled");
  assert.deepEqual((await asCourier(b.token, "GET", "/orders")).json(), { available: [], mine: [] });
  assert.equal((await assign(a.id)).statusCode, 409);
});
