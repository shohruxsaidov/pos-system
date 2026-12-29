import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Must be set before the modules are loaded.
const dir = mkdtempSync(join(tmpdir(), "pos-images-"));
process.env.DB_PATH = join(dir, "test.db");
process.env.CLOUD_API_URL = "https://cloud.test";
process.env.CLOUD_API_KEY = "secret-key";

const { db } = await import("../src/db/connection.js");
const { runMigrations } = await import("../src/db/migrate.js");
const { default: routes } = await import("../src/routes/productImages.js");
const { default: Fastify } = await import("fastify");
const { default: jwt } = await import("@fastify/jwt");
const { default: multipart } = await import("@fastify/multipart");

const realFetch = globalThis.fetch;
const NAME = `${"a".repeat(64)}.jpg`;
let app, calls = [], down = false;

before(async () => {
  await runMigrations();
  globalThis.fetch = async (url, opts = {}) => {
    if (down) throw new TypeError("fetch failed");
    calls.push({ url, ...opts });
    return opts.method === "POST"
      ? new Response(JSON.stringify({ url: `/delivery/images/${NAME}` }), { status: 201 })
      : new Response("photo", { headers: { "content-type": "image/jpeg" } });
  };
  app = Fastify();
  await app.register(jwt, { secret: "test" });
  await app.register(multipart, { limits: { fileSize: 1000 } });
  app.decorate("authenticate", async (req, reply) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: "Unauthorized" });
    }
  });
  await app.register(routes);
});
after(async () => {
  globalThis.fetch = realFetch;
  await app.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function upload(role, size = 10) {
  const body = Buffer.concat([
    Buffer.from('--b\r\nContent-Disposition: form-data; name="file"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\n'),
    Buffer.alloc(size, 7),
    Buffer.from("\r\n--b--\r\n"),
  ]);
  return app.inject({
    method: "POST", url: "/api/products/image", payload: body,
    headers: {
      "content-type": "multipart/form-data; boundary=b",
      ...(role && { authorization: `Bearer ${app.jwt.sign({ id: 1, role })}` }),
    },
  });
}

test("passes the raw file on with the cloud key", async () => {
  const res = await upload("warehouse");
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.json(), { image_url: `/delivery/images/${NAME}` });
  const call = calls.at(-1);
  assert.equal(call.url, "https://cloud.test/api/delivery/pos/images");
  assert.equal(call.headers["X-Api-Key"], "secret-key");
  assert.deepEqual(Buffer.from(call.body), Buffer.alloc(10, 7));
});

test("needs a login with rights and a file within the limit", async () => {
  const before = calls.length;
  assert.equal((await upload()).statusCode, 401);
  assert.equal((await upload("cashier")).statusCode, 403);
  assert.equal((await upload("manager", 5000)).statusCode, 413);
  assert.equal(calls.length, before);
});

test("shows photos without a login and asks the cloud only for valid names", async () => {
  const res = await app.inject(`/delivery/images/${NAME}`);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-type"], "image/jpeg");
  assert.equal(calls.at(-1).headers, undefined, "the key stays here");
  const before = calls.length;
  assert.equal((await app.inject("/delivery/images/evil.jpg")).statusCode, 404);
  assert.equal(calls.length, before);
});

test("says so when the cloud is unreachable", async () => {
  down = true;
  assert.equal((await upload("admin")).statusCode, 503);
  assert.equal((await app.inject(`/delivery/images/${NAME}`)).statusCode, 502);
  down = false;
});
