import {
  DeliveryError,
  STAFF_ROLES,
  allowedStatuses,
  createOrder,
  customerView,
  getCatalog,
  getCustomer,
  getDeliverySettings,
  getOrder,
  isOpen,
  listCustomerOrders,
  listOrders,
  saveDeliverySettings,
  setCustomerLang,
  syncWithPos,
  upsertCustomer
} from '../services/deliveryService.js'
import {
  afterOrderCreated,
  applyStatus,
  getBotStatus,
  startDeliveryBot
} from '../services/deliveryBotService.js'
import { requireApiKey } from '../utils/apiKey.js'
import { verifyInitData } from '../utils/telegramInitData.js'

export default async function deliveryRoutes(fastify) {
  // Encapsulated: applies only to the routes of this plugin.
  fastify.setErrorHandler((err, req, reply) => {
    if (err instanceof DeliveryError)
      return reply
        .code(err.statusCode)
        .send({ error: err.message, code: err.code, details: err.details })
    if (err.statusCode && err.statusCode < 500)
      return reply.code(err.statusCode).send({ error: err.message, code: 'invalid_request' })
    req.log.error(err)
    return reply.code(500).send({ error: 'Ошибка сервера', code: 'server_error' })
  })

  // ── Customer mini app ──────────────────────────────────────────

  // Authorization: tma <Telegram.WebApp.initData>
  async function customerAuth(req, reply) {
    const [scheme, ...rest] = (req.headers.authorization || '').split(' ')
    const user =
      scheme === 'tma' && verifyInitData(rest.join(' '), (await getDeliverySettings()).bot_token)
    if (!user) return reply.code(401).send({ error: 'Unauthorized', code: 'unauthorized' })
    req.customer = await upsertCustomer(user)
  }
  const customer = { onRequest: [customerAuth] }

  const profile = async (c) => {
    const s = await getDeliverySettings()
    return {
      customer: {
        name: c.name,
        phone: c.phone,
        lang: c.lang,
        lat: c.lat,
        lng: c.lng,
        address: c.address
      },
      shop: {
        name: s.store_name,
        is_open: isOpen(s),
        enabled: s.enabled,
        open_time: s.open_time,
        close_time: s.close_time
      }
    }
  }

  fastify.get('/api/delivery/app/me', customer, async (req) => profile(req.customer))

  fastify.put('/api/delivery/app/me', customer, async (req) => {
    await setCustomerLang(req.customer.id, req.body?.lang)
    return profile(await getCustomer(req.customer.id))
  })

  fastify.get('/api/delivery/app/catalog', customer, async () => getCatalog())

  fastify.get('/api/delivery/app/orders', customer, async (req) =>
    listCustomerOrders(req.customer.id)
  )

  fastify.post('/api/delivery/app/orders', customer, async (req, reply) => {
    const { order, created } = await createOrder(req.customer.id, req.body)
    if (created) afterOrderCreated(order)
    return reply.code(created ? 201 : 200).send(customerView(order))
  })

  fastify.post('/api/delivery/app/orders/:id/cancel', customer, async (req) => {
    const { id, name } = req.customer
    return customerView(
      await applyStatus(req.params.id, 'cancelled', { type: 'customer', id, name })
    )
  })

  // ── The shop's POS backend ─────────────────────────────────────
  // It has checked the user's login already and tells us who is acting.

  const pos = { onRequest: [requireApiKey] }

  const staffView = (order, role) => ({ ...order, allowed_statuses: allowedStatuses(order, role) })

  // Applied events in, new events out; the catalog can be large.
  fastify.post('/api/delivery/pos/sync', { ...pos, bodyLimit: 20 * 1024 * 1024 }, async (req) =>
    syncWithPos(req.body ?? {})
  )

  fastify.get('/api/delivery/pos/orders', pos, async (req) => {
    const { role, ...query } = req.query
    const result = await listOrders(query)
    return { ...result, data: result.data.map((o) => staffView(o, role)) }
  })

  fastify.get('/api/delivery/pos/orders/:id', pos, async (req) =>
    staffView(await getOrder(req.params.id), req.query.role)
  )

  fastify.post('/api/delivery/pos/orders/:id/status', pos, async (req) => {
    const { status, actor, delivery_fee, payment_method, reason } = req.body ?? {}
    if (!Number.isInteger(actor?.id) || !STAFF_ROLES.includes(actor.role))
      throw new DeliveryError(403, 'forbidden', 'Недостаточно прав')
    const order = await applyStatus(
      req.params.id,
      status,
      { type: 'staff', id: actor.id, name: actor.name, role: actor.role },
      { delivery_fee, payment_method, reason }
    )
    return staffView(order, actor.role)
  })

  // The token is write-only: clients learn whether one is set, not its value.
  const settingsView = async () => {
    const { enabled, staff_chat_id, app_url, open_time, close_time, bot_token } =
      await getDeliverySettings()
    return {
      enabled,
      staff_chat_id,
      app_url,
      open_time,
      close_time,
      bot_token_set: !!bot_token,
      bot: getBotStatus()
    }
  }

  fastify.get('/api/delivery/pos/settings', pos, settingsView)

  fastify.put('/api/delivery/pos/settings', pos, async (req) => {
    const saved = await saveDeliverySettings(req.body ?? {})
    if (saved.length) await startDeliveryBot()
    return settingsView()
  })
}
