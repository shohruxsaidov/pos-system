import {
  assignCourier,
  courierDay,
  courierView,
  createCourier,
  createLoginCode,
  getCourierByToken,
  listCourierOrders,
  listCouriers,
  releaseOrder,
  signIn,
  signOut,
  takeOrder,
  updateCourier
} from '../services/courierService.js'
import { applyStatus, refreshStaffMessage } from '../services/deliveryBotService.js'
import { getDeliverySettings, getOrder, notFound } from '../services/deliveryService.js'
import { requireApiKey } from '../utils/apiKey.js'
import { deliveryErrorHandler } from '../utils/deliveryErrors.js'

export default async function courierRoutes(fastify) {
  // Encapsulated: applies only to the routes of this plugin.
  fastify.setErrorHandler(deliveryErrorHandler)

  // The staff chat shows who carries the order.
  const updated = (req, order) => {
    refreshStaffMessage(order).catch((e) => req.log.error(e))
    return order
  }

  // ── Courier app ────────────────────────────────────────────────

  const app = '/api/delivery/courier'
  const courier = {
    onRequest: async (req, reply) => {
      const token = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1]
      req.courier = token && (await getCourierByToken(token))
      if (!req.courier)
        return reply.code(401).send({ error: 'Войдите заново', code: 'unauthorized' })
    }
  }

  const profile = async (c) => ({ courier: c, store_name: (await getDeliverySettings()).store_name })

  fastify.post(`${app}/login`, async (req) => {
    const { token, courier } = await signIn(req.body?.code)
    return { token, ...(await profile(courier)) }
  })

  fastify.post(`${app}/logout`, courier, async (req) => {
    await signOut(req.courier.id)
    return { ok: true }
  })

  fastify.get(`${app}/me`, courier, async (req) => profile(req.courier))
  fastify.get(`${app}/orders`, courier, async (req) => listCourierOrders(req.courier.id))
  fastify.get(`${app}/today`, courier, async (req) => courierDay(req.courier.id))

  fastify.post(`${app}/orders/:id/take`, courier, async (req) =>
    courierView(updated(req, await takeOrder(req.params.id, req.courier.id)))
  )

  fastify.post(`${app}/orders/:id/release`, courier, async (req) => {
    updated(req, await releaseOrder(req.params.id, req.courier.id))
    return { ok: true }
  })

  fastify.post(`${app}/orders/:id/status`, courier, async (req) => {
    const { status, payment_method } = req.body ?? {}
    const { id, name } = req.courier
    const order = await getOrder(req.params.id)
    // Same answer as a missing order: ids of other couriers' orders don't leak.
    if (order.courier_id !== id) throw notFound()
    // Sent again after a lost answer: already done.
    if (order.status === status) return courierView(order)
    const actor = { type: 'courier', id, name, role: 'courier' }
    return courierView(await applyStatus(order.id, status, actor, { payment_method }))
  })

  // ── The shop's POS backend ─────────────────────────────────────

  const pos = { onRequest: [requireApiKey] }
  const accounts = '/api/delivery/pos/couriers'

  fastify.get(accounts, pos, async () => listCouriers())
  fastify.post(accounts, pos, async (req, reply) =>
    reply.code(201).send(await createCourier(req.body ?? {}))
  )
  fastify.put(`${accounts}/:id`, pos, async (req) => updateCourier(req.params.id, req.body ?? {}))
  fastify.post(`${accounts}/:id/login-code`, pos, async (req) => createLoginCode(req.params.id))

  fastify.put('/api/delivery/pos/orders/:id/courier', pos, async (req) => {
    const { id, courier_id, courier_name } = updated(
      req,
      await assignCourier(req.params.id, req.body?.courier_id ?? null)
    )
    return { id, courier_id, courier_name }
  })
}
