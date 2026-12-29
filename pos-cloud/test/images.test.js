import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

// A small in-memory stand-in for RustFS. Set S3_ENDPOINT & co. to run against a real one.
const real = process.env.S3_ENDPOINT
const objects = new Map()
const fake = createServer(async (req, res) => {
  const key = new URL(req.url, 'http://x').pathname
  if (req.method === 'PUT') {
    const chunks = []
    for await (const c of req) chunks.push(c)
    objects.set(key, Buffer.concat(chunks))
    return res.end()
  }
  if (objects.has(key)) return res.end(objects.get(key))
  res.writeHead(404, { 'Content-Type': 'application/xml' })
  res.end('<Error><Code>NoSuchKey</Code></Error>')
})
let app
before(async () => {
  process.env.API_KEY = 'pos-key'
  if (!real) {
    await new Promise((r) => fake.listen(0, '127.0.0.1', r))
    process.env.S3_ENDPOINT = `http://127.0.0.1:${fake.address().port}`
    process.env.S3_ACCESS_KEY = process.env.S3_SECRET_KEY = 'x'
  }
  const { default: Fastify } = await import('fastify')
  const { default: routes } = await import('../src/routes/images.js')
  app = Fastify()
  await app.register(routes)
})
after(async () => {
  await app.close()
  fake.closeAllConnections()
  fake.close()
})

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const upload = (payload, key = 'pos-key') =>
  app.inject({
    method: 'POST', url: '/api/delivery/pos/images', payload,
    headers: { 'x-api-key': key, 'content-type': 'application/octet-stream' }
  })

test('a photo comes back unchanged and cacheable', async () => {
  const saved = await upload(png)
  assert.equal(saved.statusCode, 201)
  const { url } = saved.json()
  assert.match(url, /^\/delivery\/images\/[0-9a-f]{64}\.png$/)
  assert.equal((await upload(png)).json().url, url)
  const res = await app.inject(url)
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'image/png')
  assert.match(res.headers['cache-control'], /immutable/)
  assert.deepEqual(res.rawPayload, png)
})

test('rejects a wrong key, other files, and files over 5 MB', async () => {
  assert.equal((await upload(png, 'nope')).statusCode, 401)
  assert.equal((await upload(Buffer.from('<svg onload="x"/>'))).statusCode, 400)
  assert.equal((await upload(Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]))).statusCode, 413)
})

test('unknown and malformed names are 404', async () => {
  for (const name of [`${'0'.repeat(64)}.png`, 'x.png', '..%2f..%2fetc%2fpasswd'])
    assert.equal((await app.inject(`/delivery/images/${name}`)).statusCode, 404)
})
