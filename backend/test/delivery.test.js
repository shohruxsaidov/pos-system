import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Must be set before the modules are loaded.
const dir = mkdtempSync(join(tmpdir(), "pos-delivery-"));
process.env.DB_PATH = join(dir, "test.db");
process.env.CLOUD_API_URL = "";
process.env.CLOUD_API_KEY = "";

const { db } = await import("../src/db/connection.js");
const { runMigrations } = await import("../src/db/migrate.js");
const { syncDelivery, getDeliverySyncStatus } = await import("../src/services/deliverySyncService.js");
const { default: deliveryRoutes } = await import("../src/routes/delivery.js");
const { default: settingsRoutes } = await import("../src/routes/settings.js");
const { default: transactionRoutes } = await import("../src/routes/transactions.js");
const { default: reportRoutes } = await import("../src/routes/reports.js");
const { default: Fastify } = await import("fastify");
const { default: jwt } = await import("@fastify/jwt");

const URL_ = "https://cloud.test";
const realFetch = globalThis.fetch;
let app, users, cloud;

// Stands in for pos-cloud: keeps unacknowledged events and the last catalog.
function fakeCloud() {
  const c = { events: [], hash: null, catalog: null, calls: [], respond: null, down: false };
  c.fetch = async (url, opts) => {
    const { origin, pathname, search } = new URL(url);
    assert.equal(origin, URL_, "nothing else may be called");
    if (c.down) throw new TypeError("fetch failed");
    const body = opts.body && JSON.parse(opts.body);
    c.calls.push({ method: opts.method, path: pathname + search, body });
    const reply = (status, data) => new Response(JSON.stringify(data), { status });
    if (opts.headers["X-Api-Key"] !== "secret-key") return reply(401, { error: "Unauthorized" });
    if (pathname === "/api/delivery/pos/sync") {
      c.events = c.events.filter((e) => !body.ack.includes(e.uid));
      if (body.catalog) [c.catalog, c.hash] = [body.catalog, body.catalog.hash];
      return reply(200, { events: c.events, catalog_hash: c.hash });
    }
    return c.respond ? c.respond(reply, body) : reply(200, { enabled: true, bot_token_set: true });
  };
  return c;
}

before(async () => {
  await runMigrations();
  globalThis.fetch = (...args) => cloud.fetch(...args);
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
  await app.register(reportRoutes);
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
  cloud = fakeCloud();
  db.exec(`
    DELETE FROM delivery_applied_events; DELETE FROM audit_log;
    DELETE FROM payments; DELETE FROM transaction_items; DELETE FROM transactions;
    DELETE FROM warehouse_stock; DELETE FROM products; DELETE FROM sync_log;
    INSERT INTO products (id,name,price,cost,unit,delivery_enabled) VALUES
      (1,'Rice',10000,7000,'шт',1),(2,'Tea',2500.5,1000,'шт',1),(3,'Hidden',1,1,'шт',0);
    INSERT INTO warehouse_stock (warehouse_id,product_id,stock_qty) VALUES (1,1,10),(1,2,3.7),(1,3,5);
  `);
  setting("cloud_url", URL_);
  setting("cloud_api_key", "secret-key");
});

const asStaff = (role, method, url, payload) =>
  app.inject({ method, url, payload, headers: { authorization: `Bearer ${app.jwt.sign(users[role])}` } });
const stock = (id) =>
  db.prepare("SELECT stock_qty FROM warehouse_stock WHERE product_id=? AND warehouse_id=1").get(id).stock_qty;
const count = (table) => db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;

let seq = 0;
const order = (extra = {}) => ({
  id: ++seq, ref_no: `DLV-20260101-${seq}`, warehouse_id: 1, subtotal: 22500.5, delivery_fee: 15000,
  total: 37500.5, payment_method: null, cancel_reason: null,
  items: [
    { product_id: 1, qty: 2, unit_price: 10000, subtotal: 20000 },
    { product_id: 2, qty: 1, unit_price: 2500.5, subtotal: 2500.5 },
  ],
  ...extra,
});
const event = (o, from_status, to_status, actor = users.warehouse) => ({
  uid: crypto.randomUUID(), from_status, to_status, actor_type: "staff", actor_id: actor.id,
  actor_name: actor.name, actor_role: actor.role, created_at: "2026-01-01T10:00:00.000Z", order: o,
});

test("the catalog holds delivery products and linked staff, and is sent only when changed", async () => {
  db.prepare("UPDATE users SET telegram_id='7' WHERE id=?").run(users.manager.id);
  await syncDelivery();
  assert.deepEqual(cloud.catalog.products.map((p) => [p.id, p.stock_qty]), [[1, 10], [2, 3.7]]);
  assert.ok(!("cost" in cloud.catalog.products[0]));
  assert.deepEqual(cloud.catalog.staff.map((s) => [s.role, s.telegram_id]), [["manager", "7"]]);
  cloud.calls = [];
  await syncDelivery();
  assert.deepEqual(cloud.calls.map((c) => !!c.body.catalog), [false]);
  db.exec("UPDATE warehouse_stock SET stock_qty=9 WHERE product_id=1");
  await syncDelivery();
  assert.equal(cloud.catalog.products[0].stock_qty, 9);
});

test("a confirmed order takes stock and a delivered one becomes a sale, once", async () => {
  const o = order({ payment_method: "humo" });
  const events = [event(o, null, "created"), event(o, "created", "confirmed"), event(o, "confirmed", "delivered")];
  cloud.events = events;
  await syncDelivery();
  assert.deepEqual([stock(1), stock(2)], [8, 2.7]);
  assert.equal(cloud.events.length, 0);
  assert.equal(cloud.catalog.products[0].stock_qty, 8);
  const txn = db.prepare("SELECT * FROM transactions").get();
  assert.deepEqual(
    [txn.ref_no, txn.subtotal, txn.delivery_fee, txn.total, txn.payment_method, txn.cashier_id],
    [`TXN-${o.ref_no}`, 22500.5, 15000, 37500.5, "card", users.warehouse.id],
  );
  const pay = db.prepare("SELECT method, amount FROM payments").get();
  assert.deepEqual([pay.method, pay.amount], ["humo", 37500.5]);
  assert.deepEqual([count("transaction_items"), count("sync_log")], [2, 1]);

  cloud.events = events; // the acknowledgement was lost
  await syncDelivery();
  assert.deepEqual([stock(1), count("transactions"), cloud.events.length], [8, 1, 0]);

  // Voiding the sale uses the ordinary POS path and restocks.
  await asStaff("admin", "POST", `/api/transactions/${txn.id}/void`, {});
  assert.equal(stock(1), 10);
});

test("acknowledgements arrive together with the stock that includes them", async () => {
  await syncDelivery();
  cloud.events = [event(order(), "created", "confirmed")];
  cloud.calls = [];
  await syncDelivery();
  const acked = cloud.calls.find((c) => c.body.ack.length);
  assert.equal(acked.body.catalog.products[0].stock_qty, 8);
});

test("cancelling returns stock only if it was taken", async () => {
  const a = order();
  cloud.events = [event(a, "created", "cancelled")];
  await syncDelivery();
  assert.equal(stock(1), 10);
  cloud.events = [event(a, "created", "packed")];
  await syncDelivery();
  assert.equal(stock(1), 8);
  cloud.events = [event(a, "packed", "cancelled")];
  await syncDelivery();
  assert.equal(stock(1), 10);
});

test("an order that can't be applied is retried and doesn't block others", async () => {
  const bad = order({ items: [{ product_id: 999, qty: 1, unit_price: 1, subtotal: 1 }], payment_method: "cash" });
  const badEvents = [event(bad, "created", "confirmed"), event(bad, "confirmed", "delivered")];
  cloud.events = [...badEvents, event(order(), "created", "confirmed")];
  await syncDelivery();
  assert.equal(stock(1), 8);
  assert.deepEqual(cloud.events, badEvents);
  assert.equal(count("transactions"), 0);
  assert.match(getDeliverySyncStatus().error, /1/);
});

test("orders are read from the cloud with the user's role", async () => {
  cloud.respond = (reply) => reply(200, { data: [], total: 0 });
  assert.equal((await asStaff("cashier", "GET", "/api/delivery/orders")).statusCode, 403);
  assert.equal((await asStaff("warehouse", "GET", "/api/delivery/orders?status=active&role=admin")).statusCode, 200);
  assert.equal(cloud.calls.at(-1).path, "/api/delivery/pos/orders?role=warehouse&status=active");
});

test("a status change passes the actor on and applies the result here", async () => {
  cloud.respond = (reply) => {
    cloud.events = [event(order(), "created", "confirmed")];
    return reply(200, { id: 5, status: "confirmed" });
  };
  const res = await asStaff("manager", "POST", "/api/delivery/orders/5/status", {
    status: "confirmed", delivery_fee: 1, actor: { id: 1, role: "admin" },
  });
  assert.equal(res.json().status, "confirmed");
  const call = cloud.calls.find((c) => c.path.endsWith("/orders/5/status"));
  assert.deepEqual([call.body.actor.id, call.body.actor.role], [users.manager.id, "manager"]);
  assert.equal(stock(1), 8);
});

test("cloud failures are explained and never log the user out", async () => {
  const get = () => asStaff("admin", "GET", "/api/delivery/orders");
  cloud.respond = (reply) => reply(409, { error: "Мало", code: "out_of_stock" });
  assert.deepEqual([(await get()).statusCode, (await get()).json().error], [409, "Мало"]);
  cloud.respond = (reply) => reply(404, { message: "Route not found", statusCode: 404 });
  assert.match((await get()).json().error, /Обновите pos-cloud/);
  cloud.down = true;
  assert.equal((await get()).json().code, "cloud_unreachable");
  cloud.down = false;
  setting("cloud_api_key", "wrong");
  assert.deepEqual([(await get()).statusCode, (await get()).json().code], [502, "cloud_unauthorized"]);
  db.exec("DELETE FROM settings WHERE key LIKE 'cloud%'");
  assert.equal((await get()).json().code, "cloud_not_configured");
});

test("connecting checks the key first and never shows it", async () => {
  db.exec("DELETE FROM settings WHERE key LIKE 'cloud%'");
  const put = (body, role = "admin") => asStaff(role, "PUT", "/api/delivery/cloud", body);
  assert.equal((await put({ url: URL_, api_key: "secret-key" }, "warehouse")).statusCode, 403);
  assert.equal((await put({ url: "cloud", api_key: "x" })).statusCode, 400);
  assert.equal((await put({ url: URL_, api_key: "wrong" })).statusCode, 502);
  assert.equal((await asStaff("admin", "GET", "/api/delivery/cloud")).json().url, "");
  const ok = await put({ url: `${URL_}/`, api_key: "secret-key" });
  assert.deepEqual([ok.json().url, ok.json().api_key_set, ok.json().connected], [URL_, true, true]);
  assert.equal((await put({ url: "https://other.test" })).statusCode, 400, "a new address needs its own key");
  for (const url of ["/api/settings", "/api/delivery/cloud"])
    assert.ok(!(await asStaff("admin", "GET", url)).body.includes("secret-key"));
  await asStaff("warehouse", "PUT", "/api/settings", { cloud_url: "https://evil.test" });
  assert.equal(db.prepare("SELECT value FROM settings WHERE key='cloud_url'").get().value, URL_);
});

test("bot settings go to the cloud; the owner bot's token is refused", async () => {
  const token = "123456:" + "A".repeat(35);
  setting("telegram_bot_token", token);
  const put = (body) => asStaff("admin", "PUT", "/api/delivery/settings", body);
  assert.equal((await put({ bot_token: token })).statusCode, 400);
  assert.equal((await put({ warehouse_id: 99 })).statusCode, 400);
  assert.equal((await put({ enabled: true, warehouse_id: 1 })).json().warehouse_id, 1);
  const call = cloud.calls.find((c) => c.method === "PUT");
  assert.deepEqual([call.body.enabled, call.body.app_url], [true, `${URL_}/delivery/`]);
  assert.ok(!db.prepare("SELECT 1 FROM settings WHERE key='delivery_bot_token'").get());
});

test("the delivery product list shows the delivery warehouse's stock, without the cloud", async () => {
  const get = (role) => asStaff(role, "GET", "/api/delivery/products");
  db.exec("INSERT OR IGNORE INTO warehouses (id, name) VALUES (2,'Second'); UPDATE products SET sort_order=1 WHERE id=2");
  db.exec("INSERT INTO warehouse_stock (warehouse_id,product_id,stock_qty) VALUES (2,1,4)");
  setting("cloud_url", "");
  setting("delivery_warehouse_id", "2");
  const list = (await get("manager")).json();
  setting("delivery_warehouse_id", "1");
  assert.deepEqual(list.map((p) => [p.id, p.stock_qty]), [[2, 0], [1, 4]]);
  assert.equal(cloud.calls.length, 0);
  assert.equal((await get("warehouse")).statusCode, 403);
});

test("couriers are managed in the cloud by managers only", async () => {
  cloud.respond = (reply, body) => reply(200, { id: 4, name: "Bek", code: "ABCDE23456", courier_id: 4, courier_name: "Bek", ...body });
  assert.equal((await asStaff("warehouse", "GET", "/api/delivery/couriers")).statusCode, 403);
  assert.equal((await asStaff("manager", "POST", "/api/delivery/couriers", { name: "Bek" })).statusCode, 201);
  const code = (await asStaff("manager", "POST", "/api/delivery/couriers/4/login-code")).json();
  assert.equal(code.login_url, `${URL_}/courier-login?code=ABCDE23456`);
  assert.equal((await asStaff("manager", "PUT", "/api/delivery/orders/7/courier", { courier_id: 4 })).statusCode, 200);
  assert.deepEqual([cloud.calls.at(-1).path, cloud.calls.at(-1).body], ["/api/delivery/pos/orders/7/courier", { courier_id: 4 }]);
  const log = db.prepare("SELECT details FROM audit_log WHERE action='courier_login_code'").get();
  assert.ok(log && !JSON.stringify(log).includes("ABCDE"), "the code is not logged");
});

test("managers get app download links that point at the cloud", async () => {
  cloud.respond = (reply) => reply(200, [{ id: "courier", version: "0.0.1", size: 5, url: "/apps/courier.apk" }]);
  assert.equal((await asStaff("cashier", "GET", "/api/delivery/apps")).statusCode, 403);
  assert.deepEqual((await asStaff("manager", "GET", "/api/delivery/apps")).json(), [
    { id: "courier", version: "0.0.1", size: 5, url: `${URL_}/apps/courier.apk` },
  ]);
});

test("a sale delivered by a courier has no cashier", async () => {
  const o = order({ payment_method: "cash" });
  const by = { actor_type: "courier", actor_id: null, actor_name: "Bek", actor_role: "courier", created_at: new Date().toISOString() };
  cloud.events = [event(o, "created", "packed"), { ...event(o, "delivering", "delivered"), ...by }];
  await syncDelivery();
  const txn = db.prepare("SELECT id, cashier_id, total FROM transactions").get();
  assert.deepEqual([txn.cashier_id, txn.total], [null, 37500.5]);
  for (const url of ["/api/reports/cashiers", "/api/reports/x-report"]) {
    const body = (await asStaff("admin", "GET", url)).json();
    const row = (body.cashier_summary ?? body).find((c) => c.name === "Курьеры");
    assert.deepEqual([Number(row?.transaction_count), row?.total_sales], [1, 37500.5], url);
  }
  const list = (await asStaff("admin", "GET", "/api/transactions")).json();
  assert.equal((list.data ?? list).length, 1);
  assert.equal((await asStaff("admin", "GET", `/api/transactions/${txn.id}`)).statusCode, 200);
  const log = db.prepare("SELECT actor_name, actor_role FROM audit_log WHERE action='delivery_status' ORDER BY id DESC").get();
  assert.deepEqual([log.actor_name, log.actor_role], ["Bek", "courier"]);
});
