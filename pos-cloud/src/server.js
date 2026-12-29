import 'dotenv/config'
import { existsSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import Fastify from 'fastify'
import fjwt from '@fastify/jwt'
import fastifyStatic from '@fastify/static'
import { runMigrations } from './db/migrate.js'
import { pool } from './db/connection.js'
import syncRoutes from './routes/sync.js'
import healthRoutes from './routes/health.js'
import reportsRoutes from './routes/reports.js'
import deliveryRoutes from './routes/delivery.js'
import courierRoutes from './routes/couriers.js'
import imageRoutes from './routes/images.js'
import appRoutes from './routes/apps.js'
import { startDeliveryBot, stopDeliveryBot } from './services/deliveryBotService.js'

const fastify = Fastify({ logger: true })

fastify.register(fjwt, { secret: process.env.JWT_SECRET || 'change-this-jwt-secret' })

fastify.register(healthRoutes)
fastify.register(syncRoutes)
fastify.register(reportsRoutes)
fastify.register(deliveryRoutes)
fastify.register(courierRoutes)
fastify.register(imageRoutes)
fastify.register(appRoutes)

// Customer mini app (delivery-miniapp, `pnpm build`). The Docker image keeps
// the same relative path.
const miniAppDir = join(dirname(fileURLToPath(import.meta.url)), '../../delivery-miniapp/dist')
if (existsSync(miniAppDir)) {
  fastify.get('/delivery', (req, reply) => reply.redirect('/delivery/'))
  fastify.register(fastifyStatic, {
    root: miniAppDir,
    prefix: '/delivery/',
    // index.html names the hashed assets, so a stale copy breaks after updates
    setHeaders: (reply, path) => {
      if (path.endsWith('.html')) reply.header('Cache-Control', 'no-cache')
    }
  })
} else {
  fastify.log.warn('delivery-miniapp/dist not found; /delivery/ is off')
}

fastify.addHook('onClose', async () => {
  stopDeliveryBot()
  await pool.end()
  fastify.log.info('Database pool closed')
})

const shutdown = async (signal) => {
  fastify.log.info({ signal }, 'Shutting down')
  try {
    await fastify.close()
    process.exit(0)
  } catch (err) {
    fastify.log.error(err)
    process.exit(1)
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

const start = async () => {
  try {
    await runMigrations()
    await fastify.listen({ port: Number(process.env.PORT) || 3001, host: '0.0.0.0' })
    await startDeliveryBot()
  } catch (err) {
    fastify.log.error(err)
    process.exit(1)
  }
}

start()
