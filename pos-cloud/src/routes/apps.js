import fastifyStatic from '@fastify/static'
import { latestRelease, listReleases } from '../services/appReleases.js'
import { requireApiKey } from '../utils/apiKey.js'

export default async function appRoutes(fastify) {
  // Only for reply.download(), which also lets phones resume a broken download.
  await fastify.register(fastifyStatic, { root: import.meta.dirname, serve: false })

  // The shop's POS backend adds this server's address to `url`.
  fastify.get('/api/delivery/pos/apps', { onRequest: [requireApiKey] }, async () =>
    (await listReleases()).map(({ id, version, size }) => ({ id, version, size, url: `/apps/${id}.apk` }))
  )

  // Public: the courier app looks here for updates.
  fastify.get('/apps/:id/latest', async (req, reply) => {
    const release = await latestRelease(req.params.id)
    if (!release) return reply.code(404).send({ error: 'Not found', code: 'not_found' })
    return reply.header('Cache-Control', 'no-cache').send({ version: release.version, size: release.size })
  })

  // Public: phones open it from a QR code. The address has no version, so a
  // printed code always gives the newest app.
  fastify.get('/apps/:id.apk', async (req, reply) => {
    const release = await latestRelease(req.params.id)
    if (!release) return reply.code(404).send({ error: 'Not found', code: 'not_found' })
    return reply.download(release.file, release.file, { root: release.dir })
  })
}
