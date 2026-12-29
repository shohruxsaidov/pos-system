import { pool, withTransaction } from '../db/connection.js'
import { roundMoney, sumMoney } from '../utils/money.js'

// Customers, orders and their status rules. The shop's POS owns stock and
// sales: it reads order events through syncWithPos() and applies them itself.

export const STATUSES = ['created', 'confirmed', 'packed', 'delivering', 'delivered', 'cancelled']
const RANK = { created: 0, confirmed: 1, packed: 2, delivering: 3, delivered: 4 }
export const STAFF_ROLES = ['admin', 'manager', 'warehouse']
const MANAGER_ROLES = ['admin', 'manager']
export const PAYMENT_METHODS = ['cash', 'uzcard', 'humo']

const MAX_QTY = 999
const MAX_LINES = 100
const MAX_UNCONFIRMED_ORDERS = 5
const EVENTS_PER_SYNC = 100

/** `code` is stable for clients to translate; `message` is for staff UIs. */
export class DeliveryError extends Error {
  constructor(statusCode, code, message, details) {
    super(message)
    this.statusCode = statusCode
    this.code = code
    this.details = details
  }
}

const rowsOf = async (db, sql, params) => (await db.query(sql, params)).rows
const rowOf = async (db, sql, params) => (await db.query(sql, params)).rows[0]

// Status changes and POS syncs both read and move available stock. Taking
// turns keeps two orders from being confirmed against the same goods.
export const lockStock = (db) => db.query("SELECT pg_advisory_xact_lock(hashtext('delivery_stock'))")

// ── Settings ─────────────────────────────────────────────────────

/** Settings the POS edits, plus shop facts it sends along with the catalog. */
export async function getDeliverySettings(db = pool) {
  const rows = await rowsOf(db, 'SELECT key, value FROM delivery_settings')
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]))
  return {
    enabled: s.enabled === 'true',
    bot_token: s.bot_token || '',
    staff_chat_id: s.staff_chat_id || '',
    app_url: s.app_url || '',
    open_time: s.open_time || '09:00',
    close_time: s.close_time || '21:00',
    store_name: s.store_name || '',
    timezone: s.timezone || 'Asia/Tashkent',
    warehouse_id: s.warehouse_id ? Number(s.warehouse_id) : null,
    catalog_hash: s.catalog_hash || null
  }
}

async function writeSettings(db, values) {
  for (const [key, value] of Object.entries(values))
    await db.query(
      `INSERT INTO delivery_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      [key, String(value)]
    )
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** Returns the names of the saved settings. */
export async function saveDeliverySettings(input) {
  const updates = {}
  const bad = (msg) => {
    throw new DeliveryError(400, 'invalid_settings', msg)
  }

  if (input.enabled !== undefined) updates.enabled = input.enabled ? 'true' : 'false'
  // An empty token means "unchanged": the UI never receives the saved one.
  if (input.bot_token) {
    const token = String(input.bot_token).trim()
    if (!/^\d+:[\w-]{30,}$/.test(token)) bad('Неверный формат токена бота')
    updates.bot_token = token
  }
  if (input.staff_chat_id !== undefined) {
    const id = String(input.staff_chat_id).trim()
    if (id && !/^-?\d+$/.test(id)) bad('ID чата сотрудников должен быть числом')
    updates.staff_chat_id = id
  }
  if (input.app_url !== undefined) {
    const url = String(input.app_url).trim()
    if (url && !/^https:\/\/\S+$/.test(url))
      bad('Адрес мини-приложения должен начинаться с https://')
    updates.app_url = url
  }
  for (const key of ['open_time', 'close_time']) {
    if (input[key] === undefined) continue
    if (!TIME_RE.test(input[key])) bad('Время должно быть в формате ЧЧ:ММ')
    updates[key] = input[key]
  }
  await withTransaction((db) => writeSettings(db, updates))
  return Object.keys(updates)
}

/** Opening hours are in the shop's time zone, not this server's. */
export function isOpen(settings, at = new Date()) {
  if (!settings.enabled) return false
  const minutes = (t) => {
    const [h, m] = t.split(':').map(Number)
    return h * 60 + m
  }
  const cur = minutes(
    at.toLocaleTimeString('en-GB', {
      timeZone: settings.timezone,
      hour: '2-digit',
      minute: '2-digit'
    })
  )
  const open = minutes(settings.open_time)
  const close = minutes(settings.close_time)
  if (open === close) return true // round the clock
  return open < close
    ? cur >= open && cur < close
    : cur >= open || cur < close // past midnight
}

// ── Customers and staff ──────────────────────────────────────────

export function upsertCustomer(tgUser) {
  const name = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ')
  return rowOf(
    pool,
    `INSERT INTO delivery_customers (telegram_id, name, username, lang)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (telegram_id) DO UPDATE SET name = excluded.name, username = excluded.username
     RETURNING *`,
    [String(tgUser.id), name, tgUser.username || null, tgUser.language_code === 'ru' ? 'ru' : 'uz']
  )
}

export async function setCustomerPhone(customerId, phone) {
  const digits = String(phone).replace(/\D/g, '')
  await pool.query('UPDATE delivery_customers SET phone=$1 WHERE id=$2', [`+${digits}`, customerId])
}

export async function setCustomerLang(customerId, lang) {
  if (!['uz', 'ru'].includes(lang))
    throw new DeliveryError(400, 'invalid_lang', 'lang must be uz or ru')
  await pool.query('UPDATE delivery_customers SET lang=$1 WHERE id=$2', [lang, customerId])
}

export const getCustomer = (id) =>
  rowOf(pool, 'SELECT * FROM delivery_customers WHERE id=$1', [id])

/** The POS user linked to a Telegram account, or undefined. */
export const getStaffByTelegramId = (telegramId) =>
  rowOf(pool, 'SELECT id, name, role FROM delivery_staff WHERE telegram_id=$1', [String(telegramId)])

// ── Catalog ──────────────────────────────────────────────────────

const wholeUnits = (qty) => Math.min(MAX_QTY, Math.max(0, Math.floor(qty)))

export async function getCatalog() {
  const products = await rowsOf(
    pool,
    `SELECT p.id, p.name, p.price, p.unit, p.image_url, p.category_id, s.qty
     FROM delivery_products p JOIN delivery_product_stock s ON s.id = p.id
     ORDER BY p.position`
  )
  const categories = await rowsOf(
    pool,
    `SELECT id, name, color FROM delivery_categories c
     WHERE EXISTS (SELECT 1 FROM delivery_products p WHERE p.category_id = c.id)
     ORDER BY id`
  )
  return {
    categories,
    products: products.map(({ qty, ...p }) => ({ ...p, available: wholeUnits(qty) }))
  }
}

// ── Orders: reading ──────────────────────────────────────────────

export const notFound = () => new DeliveryError(404, 'not_found', 'Заказ не найден')

/** Ids come from URLs; anything that isn't a Postgres integer finds nothing. */
function orderId(id) {
  const n = Number(id)
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw notFound()
  return n
}

export async function getOrder(id, db = pool) {
  const order = await rowOf(
    db,
    `SELECT o.*, c.name AS courier_name
     FROM delivery_orders o LEFT JOIN delivery_couriers c ON c.id = o.courier_id WHERE o.id=$1`,
    [orderId(id)]
  )
  if (!order) throw notFound()
  order.items = await rowsOf(
    db,
    'SELECT * FROM delivery_order_items WHERE order_id=$1 ORDER BY id',
    [order.id]
  )
  order.events = await rowsOf(
    db,
    `SELECT id, from_status, to_status, actor_type, actor_id, actor_name, created_at
     FROM delivery_order_events WHERE order_id=$1 ORDER BY id`,
    [order.id]
  )
  return order
}

export const getOrderByRef = (ref) =>
  rowOf(pool, 'SELECT * FROM delivery_orders WHERE ref_no=$1', [ref])

export async function listOrders({ status, search, page, limit } = {}) {
  page = Math.min(1e6, Math.max(1, parseInt(page, 10) || 1))
  limit = Math.min(200, Math.max(1, parseInt(limit, 10) || 50))
  const where = ['TRUE']
  const params = []
  if (status === 'active') {
    where.push("status NOT IN ('delivered','cancelled')")
  } else if (STATUSES.includes(status)) {
    params.push(status)
    where.push(`status = $${params.length}`)
  }
  if (search) {
    params.push(`%${String(search).replace(/[\\%_]/g, '\\$&')}%`)
    const p = `$${params.length}`
    where.push(`(ref_no ILIKE ${p} OR phone ILIKE ${p} OR customer_name ILIKE ${p})`)
  }
  const clause = where.join(' AND ')
  const data = await rowsOf(
    pool,
    `SELECT o.*, (SELECT COUNT(*)::int FROM delivery_order_items i WHERE i.order_id = o.id) AS item_count,
       (SELECT c.name FROM delivery_couriers c WHERE c.id = o.courier_id) AS courier_name
     FROM delivery_orders o WHERE ${clause}
     ORDER BY o.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
    params
  )
  const { n } = await rowOf(
    pool,
    `SELECT COUNT(*)::int AS n FROM delivery_orders WHERE ${clause}`,
    params
  )
  const counts = await rowsOf(
    pool,
    'SELECT status, COUNT(*)::int AS n FROM delivery_orders GROUP BY status'
  )
  return {
    data,
    total: n,
    page,
    limit,
    counts: Object.fromEntries(counts.map((r) => [r.status, r.n]))
  }
}

export async function listCustomerOrders(customerId) {
  const ids = await rowsOf(
    pool,
    'SELECT id FROM delivery_orders WHERE customer_id=$1 ORDER BY id DESC LIMIT 30',
    [customerId]
  )
  const orders = []
  for (const { id } of ids) orders.push(customerView(await getOrder(id)))
  return orders
}

const customerCanCancel = (o) => ['created', 'confirmed'].includes(o.status)

/** What a customer may see of an order: no staff names or internal ids. */
export function customerView(o) {
  return {
    id: o.id,
    ref_no: o.ref_no,
    status: o.status,
    address: o.address,
    comment: o.comment,
    subtotal: o.subtotal,
    delivery_fee: o.delivery_fee,
    total: o.total,
    created_at: o.created_at,
    can_cancel: customerCanCancel(o),
    items: o.items.map((i) => ({
      product_id: i.product_id,
      name: i.product_name,
      unit: i.unit,
      qty: i.qty,
      unit_price: i.unit_price,
      subtotal: i.subtotal
    })),
    events: o.events.map((e) => ({ status: e.to_status, at: e.created_at }))
  }
}

// ── Orders: creating ─────────────────────────────────────────────

function text(value, max) {
  // Postgres text can't hold NUL
  return String(value ?? '').replaceAll('\0', '').trim().slice(0, max)
}

function coordinate(value, limit) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n) || Math.abs(n) > limit)
    throw new DeliveryError(400, 'invalid_location', 'Неверные координаты')
  return n
}

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length)
    throw new DeliveryError(400, 'empty_basket', 'Корзина пуста')
  if (items.length > MAX_LINES)
    throw new DeliveryError(400, 'invalid_items', 'Слишком много позиций')
  const qtyById = new Map()
  for (const item of items) {
    const id = Number(item?.product_id)
    const qty = Number(item?.qty)
    if (!Number.isInteger(id) || !Number.isInteger(qty) || qty < 1)
      throw new DeliveryError(400, 'invalid_items', 'Неверное количество товара')
    qtyById.set(id, (qtyById.get(id) || 0) + qty)
  }
  for (const qty of qtyById.values())
    if (qty > MAX_QTY)
      throw new DeliveryError(400, 'invalid_items', 'Слишком большое количество')
  return qtyById
}

/** Returns { order, created }; created is false when a retry hit client_ref. */
export const createOrder = (customerId, input) =>
  withTransaction(async (db) => {
    // The row lock makes a double tap wait and then find the first order.
    const customer = await rowOf(
      db,
      'SELECT * FROM delivery_customers WHERE id=$1 FOR UPDATE',
      [customerId]
    )
    const clientRef = text(input?.client_ref, 64)
    if (!clientRef) throw new DeliveryError(400, 'invalid_request', 'client_ref required')

    const existing = await rowOf(
      db,
      'SELECT id FROM delivery_orders WHERE customer_id=$1 AND client_ref=$2',
      [customerId, clientRef]
    )
    if (existing) return { order: await getOrder(existing.id, db), created: false }

    const settings = await getDeliverySettings(db)
    if (!isOpen(settings) || !settings.warehouse_id)
      throw new DeliveryError(409, 'closed', 'Приём заказов сейчас закрыт')
    if (!customer.phone)
      throw new DeliveryError(400, 'phone_required', 'Нужен номер телефона')

    const address = text(input.address, 500)
    if (address.length < 3)
      throw new DeliveryError(400, 'address_required', 'Укажите адрес')
    let lat = coordinate(input.lat, 90)
    let lng = coordinate(input.lng, 180)
    if (lat === null || lng === null) lat = lng = null

    const { n } = await rowOf(
      db,
      "SELECT COUNT(*)::int AS n FROM delivery_orders WHERE customer_id=$1 AND status='created'",
      [customerId]
    )
    if (n >= MAX_UNCONFIRMED_ORDERS)
      throw new DeliveryError(429, 'too_many_orders', 'Слишком много новых заказов')

    // Names, prices and stock always come from the database, never the client.
    const wanted = normalizeItems(input.items)
    const found = await rowsOf(
      db,
      `SELECT p.id, p.name, p.unit, p.price, s.qty AS stock
       FROM delivery_products p JOIN delivery_product_stock s ON s.id = p.id
       WHERE p.id::text = ANY($1)`,
      [[...wanted.keys()].map(String)]
    )
    const byId = new Map(found.map((p) => [p.id, p]))
    const lines = []
    const shortages = []
    for (const [productId, qty] of wanted) {
      const p = byId.get(productId)
      const available = p ? wholeUnits(p.stock) : 0
      if (available < qty) shortages.push({ product_id: productId, name: p?.name ?? null, available })
      else lines.push({ ...p, qty, subtotal: roundMoney(p.price * qty) })
    }
    if (shortages.length)
      throw new DeliveryError(409, 'out_of_stock', 'Недостаточно товара', shortages)

    const subtotal = sumMoney(lines.map((l) => l.subtotal))
    // A price changed after the customer loaded the catalog: make them look again.
    if (
      input.expected_subtotal !== undefined &&
      !(Math.abs(Number(input.expected_subtotal) - subtotal) <= 0.001)
    )
      throw new DeliveryError(409, 'price_changed', 'Цены изменились')

    const ts = new Date()
    const { id } = await rowOf(
      db,
      "SELECT nextval(pg_get_serial_sequence('delivery_orders', 'id'))::int AS id"
    )
    const refNo = `DLV-${ts.toISOString().slice(0, 10).replace(/-/g, '')}-${String(id).padStart(4, '0')}`
    await db.query(
      `INSERT INTO delivery_orders
         (id, ref_no, client_ref, customer_id, customer_name, phone, lat, lng, address,
          comment, warehouse_id, subtotal, total, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12,$13,$13)`,
      [
        id, refNo, clientRef, customerId, customer.name, customer.phone, lat, lng, address,
        text(input.comment, 500) || null, settings.warehouse_id, subtotal, ts
      ]
    )
    for (const l of lines)
      await db.query(
        `INSERT INTO delivery_order_items (order_id, product_id, product_name, unit, qty, unit_price, subtotal)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, l.id, l.name, l.unit, l.qty, l.price, l.subtotal]
      )
    await db.query('UPDATE delivery_customers SET lat=$1, lng=$2, address=$3 WHERE id=$4', [
      lat, lng, address, customerId
    ])
    await addEvent(db, id, null, 'created', { type: 'customer', name: customer.name }, ts)
    return { order: await getOrder(id, db), created: true }
  })

const addEvent = (db, order, from, to, actor, ts) =>
  db.query(
    `INSERT INTO delivery_order_events
       (order_id, from_status, to_status, actor_type, actor_id, actor_name, actor_role, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [order, from, to, actor.type, actor.id ?? null, actor.name ?? null, actor.role ?? null, ts]
  )

// ── Orders: status flow ──────────────────────────────────────────

const COURIER_STEPS = { packed: ['delivering'], delivering: ['delivered'] }

/** Statuses this role may move the order to now; UIs build buttons from it. */
export function allowedStatuses(order, role) {
  if (role === 'courier') return COURIER_STEPS[order.status] ?? []
  const rank = RANK[order.status]
  if (rank === undefined || rank === RANK.delivered) return []
  const isManager = MANAGER_ROLES.includes(role)
  if (!isManager && role !== 'warehouse') return []
  // Warehouse staff can't take an order past the manager's confirmation.
  if (!isManager && rank < RANK.confirmed) return []
  const forward = Object.keys(RANK).filter((s) => RANK[s] > rank)
  return isManager ? [...forward, 'cancelled'] : forward
}

async function assertStock(db, order) {
  const rows = await rowsOf(db, 'SELECT id, qty FROM delivery_product_stock WHERE id = ANY($1)', [
    order.items.map((i) => i.product_id)
  ])
  const stock = new Map(rows.map((r) => [r.id, r.qty]))
  const shortages = order.items
    // A product taken off delivery since is unknown here; staff decide.
    .filter((i) => stock.has(i.product_id) && stock.get(i.product_id) < i.qty)
    .map((i) => ({
      product_id: i.product_id,
      name: i.product_name,
      need: i.qty,
      available: stock.get(i.product_id)
    }))
  if (shortages.length)
    throw new DeliveryError(
      409,
      'out_of_stock',
      'Недостаточно товара: ' +
        shortages.map((s) => `${s.name} (нужно ${s.need}, есть ${s.available})`).join(', '),
      shortages
    )
}

function parseFee(value) {
  const fee = typeof value === 'string' && !value.trim() ? NaN : Number(value ?? NaN)
  if (!Number.isFinite(fee) || fee < 0 || fee > 1e9)
    throw new DeliveryError(400, 'fee_required', 'Укажите стоимость доставки')
  return roundMoney(fee)
}

/**
 * Move an order to `to`. actor: { type: 'staff', id, name, role },
 * { type: 'courier', id: <delivery_couriers.id>, name, role: 'courier' } or
 * { type: 'customer', id: <delivery_customers.id>, name }.
 * The POS moves stock and records the sale when it receives the event.
 */
export const changeStatus = (id, to, actor, { delivery_fee, payment_method, reason } = {}) =>
  withTransaction(async (db) => {
    await lockStock(db)
    const order = await getOrder(id, db)
    const from = order.status
    if (!STATUSES.includes(to))
      throw new DeliveryError(400, 'invalid_status', 'Неизвестный статус')

    if (actor.type === 'customer') {
      // Same answer as a missing order, so ids of other customers don't leak.
      if (order.customer_id !== actor.id) throw notFound()
      if (to !== 'cancelled' || !customerCanCancel(order))
        throw new DeliveryError(409, 'cannot_cancel', 'Заказ уже нельзя отменить')
    } else if (actor.type === 'courier' && order.courier_id !== actor.id) {
      throw notFound() // handed to someone else meanwhile
    } else if (!allowedStatuses(order, actor.role).includes(to)) {
      // Tell "your role can't" apart from "nobody can from this status".
      if (allowedStatuses(order, 'admin').includes(to))
        throw new DeliveryError(403, 'forbidden', 'Недостаточно прав')
      throw new DeliveryError(409, 'invalid_transition', 'Статус заказа уже изменился')
    }

    if (to === 'cancelled') {
      order.cancel_reason = text(reason, 300) || null
    } else {
      if (from === 'created') {
        order.delivery_fee = parseFee(delivery_fee)
        order.total = roundMoney(order.subtotal + order.delivery_fee)
        // Stock here is of the current warehouse, so take the goods from it.
        order.warehouse_id = (await getDeliverySettings(db)).warehouse_id ?? order.warehouse_id
        await assertStock(db, order)
      }
      if (to === 'delivered') {
        if (!PAYMENT_METHODS.includes(payment_method))
          throw new DeliveryError(400, 'payment_required', 'Выберите способ оплаты')
        order.payment_method = payment_method
      }
    }

    const ts = new Date()
    await db.query(
      `UPDATE delivery_orders SET status=$1, delivery_fee=$2, total=$3, warehouse_id=$4,
         payment_method=$5, cancel_reason=$6, updated_at=$7 WHERE id=$8`,
      [
        to, order.delivery_fee, order.total, order.warehouse_id,
        order.payment_method, order.cancel_reason, ts, order.id
      ]
    )
    // Customer and courier ids are not POS user ids, so they stay out of actor_id.
    const logged = actor.type === 'staff' ? actor : { ...actor, id: null }
    await addEvent(db, order.id, from, to, logged, ts)
    return getOrder(order.id, db)
  })

export const setStaffMessage = (id, chatId, messageId) =>
  pool.query('UPDATE delivery_orders SET staff_chat_id=$1, staff_message_id=$2 WHERE id=$3', [
    String(chatId), messageId, id
  ])

// ── POS sync ─────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * One exchange with the POS. `ack` lists event uids it has applied; `catalog`
 * is sent when it differs from the copy here. They must be stored together:
 * the new stock figures already include the acknowledged events.
 */
export const syncWithPos = ({ ack = [], catalog } = {}) =>
  withTransaction(async (db) => {
    if (!Array.isArray(ack) || !ack.every((u) => UUID_RE.test(u)))
      throw new DeliveryError(400, 'invalid_request', 'ack must be a list of event ids')
    await lockStock(db)
    if (ack.length)
      await db.query(
        'UPDATE delivery_order_events SET pos_applied = TRUE WHERE uid = ANY($1::uuid[])',
        [ack]
      )
    if (catalog) await replaceCatalog(db, catalog)

    const events = await rowsOf(
      db,
      `SELECT * FROM delivery_order_events WHERE NOT pos_applied ORDER BY id LIMIT ${EVENTS_PER_SYNC}`
    )
    const orders = new Map()
    for (const { order_id: id } of events)
      if (!orders.has(id)) orders.set(id, await getOrder(id, db))
    return {
      catalog_hash: (await getDeliverySettings(db)).catalog_hash,
      events: events.map((e) => {
        const o = orders.get(e.order_id)
        return {
          uid: e.uid,
          from_status: e.from_status,
          to_status: e.to_status,
          actor_type: e.actor_type,
          actor_id: e.actor_id,
          actor_name: e.actor_name,
          actor_role: e.actor_role,
          created_at: e.created_at,
          order: {
            id: o.id,
            ref_no: o.ref_no,
            warehouse_id: o.warehouse_id,
            subtotal: o.subtotal,
            delivery_fee: o.delivery_fee,
            total: o.total,
            payment_method: o.payment_method,
            cancel_reason: o.cancel_reason,
            items: o.items
          }
        }
      })
    }
  })

async function replaceCatalog(db, c) {
  const lists = [c.categories, c.products, c.staff]
  if (!c.hash || !Number.isInteger(c.warehouse_id) || !lists.every(Array.isArray))
    throw new DeliveryError(400, 'invalid_request', 'Invalid catalog')
  await db.query('DELETE FROM delivery_categories')
  await db.query('DELETE FROM delivery_products')
  await db.query('DELETE FROM delivery_staff')
  await db.query(
    `INSERT INTO delivery_categories (id, name, color)
     SELECT id, name, color FROM jsonb_to_recordset($1::jsonb) AS x(id int, name text, color text)`,
    [JSON.stringify(c.categories)]
  )
  await db.query(
    `INSERT INTO delivery_products (id, name, price, unit, image_url, category_id, position, stock_qty)
     SELECT id, name, price, unit, image_url, category_id, position, stock_qty
     FROM jsonb_to_recordset($1::jsonb) AS x(id int, name text, price float8, unit text,
       image_url text, category_id int, position int, stock_qty float8)`,
    [JSON.stringify(c.products.map((p, position) => ({ ...p, position })))]
  )
  await db.query(
    `INSERT INTO delivery_staff (id, name, role, telegram_id)
     SELECT id, name, role, telegram_id
     FROM jsonb_to_recordset($1::jsonb) AS x(id int, name text, role text, telegram_id text)`,
    [JSON.stringify(c.staff)]
  )
  await writeSettings(db, {
    store_name: c.store_name ?? '',
    timezone: validTimezone(c.timezone),
    warehouse_id: c.warehouse_id,
    catalog_hash: c.hash
  })
}

function validTimezone(tz) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return tz || 'Asia/Tashkent'
  } catch {
    return 'Asia/Tashkent'
  }
}
