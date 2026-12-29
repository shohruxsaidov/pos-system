import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'pos-apps-'))
const dir = join(root, 'pos-mobile-flutter/releases')
let app

before(async () => {
  process.env.API_KEY = 'pos-key'
  process.env.APP_RELEASES_ROOT = root
  mkdirSync(dir, { recursive: true })
  for (const v of ['0.0.2', '0.0.9', '0.0.10']) writeFileSync(join(dir, `admin-pos-v${v}.apk`), `apk ${v}`)
  writeFileSync(join(dir, 'admin-pos-v9-debug.apk'), 'not a release')
  const { default: Fastify } = await import('fastify')
  const { default: fastifyStatic } = await import('@fastify/static')
  const { default: routes } = await import('../src/routes/apps.js')
  app = Fastify()
  app.register(routes)
  app.register(fastifyStatic, { root, prefix: '/delivery/' }) // as in server.js
  await app.ready()
})
after(async () => {
  await app.close()
  rmSync(root, { recursive: true, force: true })
})

test('lists the newest version of each app that has one, for the POS only', async () => {
  assert.equal((await app.inject('/api/delivery/pos/apps')).statusCode, 401)
  const res = await app.inject({ url: '/api/delivery/pos/apps', headers: { 'x-api-key': 'pos-key' } })
  assert.deepEqual(res.json(), [{ id: 'admin-pos', version: '0.0.10', size: 10, url: '/apps/admin-pos.apk' }])
})

test('downloads the newest APK without a login, also in parts', async () => {
  const res = await app.inject('/apps/admin-pos.apk')
  assert.equal(res.statusCode, 200)
  assert.equal(res.body, 'apk 0.0.10')
  assert.equal(res.headers['content-type'], 'application/vnd.android.package-archive')
  assert.match(res.headers['content-disposition'], /attachment; filename="?admin-pos-v0\.0\.10\.apk"?$/)
  const part = await app.inject({ url: '/apps/admin-pos.apk', headers: { range: 'bytes=4-' } })
  assert.equal(part.statusCode, 206)
  assert.equal(part.body, '0.0.10')
})

test('a new release is served at the same address', async () => {
  writeFileSync(join(dir, 'admin-pos-v0.1.0.apk'), 'new')
  assert.equal((await app.inject('/apps/admin-pos.apk')).body, 'new')
  assert.deepEqual((await app.inject('/apps/admin-pos/latest')).json(), { version: '0.1.0', size: 3 })
})

test('missing and unknown apps are 404', async () => {
  for (const id of ['courier', 'x', '..%2f..%2fetc%2fpasswd'])
    for (const path of [`${id}.apk`, `${id}/latest`])
      assert.equal((await app.inject(`/apps/${path}`)).statusCode, 404)
})
