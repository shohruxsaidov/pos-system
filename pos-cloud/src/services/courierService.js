import { createHash, randomBytes, randomInt } from 'crypto'
import { pool, withTransaction } from '../db/connection.js'
import { sumMoney } from '../utils/money.js'
import {
  DeliveryError,
  PAYMENT_METHODS,
  allowedStatuses,
  getDeliverySettings,
  getOrder,
  lockStock,
  notFound
} from './deliveryService.js'

// Couriers: their accounts, sign-in, and who carries which order. Status
// rules stay in deliveryService; couriers only move orders they have taken.

const CODE_HOURS = 24
// No 0/O, 1/I/L: codes are sometimes typed by hand.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const CODE_LENGTH = 10

const hash = (s) => createHash('sha256').update(s).digest('hex')
const rowsOf = async (db, sql, params) => (await db.query(sql, params)).rows
const rowOf = async (db, sql, params) => (await db.query(sql, params)).rows[0]
const isId = (v) => Number.isInteger(v) && v > 0 && v <= 2147483647

// ── Accounts, managed from the POS ───────────────────────────────

const ACCOUNT = `c.id, c.name, c.phone, c.is_active, c.token_hash IS NOT NULL AS signed_in,
  (SELECT COUNT(*)::int FROM delivery_orders o
   WHERE o.courier_id = c.id AND o.status IN ('confirmed','packed','delivering')) AS active_orders`

export const listCouriers = () =>
  rowsOf(pool, `SELECT ${ACCOUNT} FROM delivery_couriers c ORDER BY c.is_active DESC, c.name, c.id`)

async function getCourier(id) {
  const c = isId(Number(id)) &&
    (await rowOf(pool, `SELECT ${ACCOUNT} FROM delivery_couriers c WHERE c.id=$1`, [Number(id)]))
  if (!c) throw new DeliveryError(404, 'not_found', 'Курьер не найден')
  return c
}

function accountInput({ name, phone }) {
  const cleanName = String(name ?? '').replaceAll('\0', '').trim().slice(0, 100)
  if (!cleanName) throw new DeliveryError(400, 'invalid_courier', 'Укажите имя курьера')
  let digits = String(phone ?? '').replace(/\D/g, '').slice(0, 15)
  if (digits.length === 9) digits = `998${digits}` // a local number without the country code
  return [cleanName, digits ? `+${digits}` : null]
}

export async function createCourier(input) {
  const { id } = await rowOf(
    pool,
    'INSERT INTO delivery_couriers (name, phone) VALUES ($1,$2) RETURNING id',
    accountInput(input)
  )
  return getCourier(id)
}

export async function updateCourier(id, input) {
  const before = await getCourier(id)
  const active = input.is_active === undefined ? before.is_active : !!input.is_active
  // Switching a courier off also signs their phone out.
  await pool.query(
    `UPDATE delivery_couriers SET name=$1, phone=$2, is_active=$3,
       token_hash      = CASE WHEN $3 THEN token_hash END,
       login_code_hash = CASE WHEN $3 THEN login_code_hash END
     WHERE id=$4`,
    [...accountInput({ ...before, ...input }), active, before.id]
  )
  return getCourier(before.id)
}

/** A one-time code for the app. A new code replaces the previous one. */
export async function createLoginCode(id) {
  const courier = await getCourier(id)
  if (!courier.is_active) throw new DeliveryError(409, 'courier_inactive', 'Курьер отключён')
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('')
  const expires = new Date(Date.now() + CODE_HOURS * 3600e3)
  await pool.query(
    'UPDATE delivery_couriers SET login_code_hash=$1, login_code_expires=$2 WHERE id=$3',
    [hash(code), expires, courier.id]
  )
  return { code, expires_at: expires }
}

// ── Sign-in ──────────────────────────────────────────────────────

/** Swaps a one-time code for a token; an earlier phone is signed out. */
export async function signIn(code) {
  const clean = String(code ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
  const token = randomBytes(32).toString('base64url')
  const courier = await rowOf(
    pool,
    `UPDATE delivery_couriers SET token_hash=$1, login_code_hash=NULL, login_code_expires=NULL
     WHERE login_code_hash=$2 AND login_code_expires > NOW() AND is_active
     RETURNING id, name`,
    [hash(token), hash(clean)]
  )
  if (!courier)
    throw new DeliveryError(400, 'invalid_code', 'Код не подошёл или устарел. Попросите новый у менеджера')
  return { token, courier }
}

export const getCourierByToken = (token) =>
  rowOf(pool, 'SELECT id, name FROM delivery_couriers WHERE token_hash=$1 AND is_active', [hash(token)])

export const signOut = (id) =>
  pool.query('UPDATE delivery_couriers SET token_hash=NULL WHERE id=$1', [id])

// ── Orders ───────────────────────────────────────────────────────

/** Before taking an order a courier sees where it goes, but not who ordered. */
const availableView = (o) => ({
  id: o.id,
  ref_no: o.ref_no,
  address: o.address,
  lat: o.lat,
  lng: o.lng,
  item_count: o.item_count,
  delivery_fee: o.delivery_fee,
  total: o.total,
  created_at: o.created_at
})

export const courierView = (o) => ({
  ...availableView({ ...o, item_count: o.items.length }),
  status: o.status,
  customer_name: o.customer_name,
  phone: o.phone,
  comment: o.comment,
  subtotal: o.subtotal,
  payment_method: o.payment_method,
  allowed_statuses: allowedStatuses(o, 'courier'),
  items: o.items.map((i) => ({
    name: i.product_name,
    unit: i.unit,
    qty: i.qty,
    subtotal: i.subtotal
  }))
})

export async function listCourierOrders(courierId) {
  const available = await rowsOf(
    pool,
    `SELECT o.*, (SELECT COUNT(*)::int FROM delivery_order_items i WHERE i.order_id = o.id) AS item_count
     FROM delivery_orders o WHERE o.status='packed' AND o.courier_id IS NULL ORDER BY o.id LIMIT 100`
  )
  const ids = await rowsOf(
    pool,
    `SELECT id FROM delivery_orders
     WHERE courier_id=$1 AND status IN ('confirmed','packed','delivering') ORDER BY id`,
    [courierId]
  )
  const mine = []
  for (const { id } of ids) mine.push(courierView(await getOrder(id)))
  return { available: available.map(availableView), mine }
}

/** What the courier delivered today (the shop's day) and the money taken. */
export async function courierDay(courierId) {
  const { timezone } = await getDeliverySettings()
  const orders = await rowsOf(
    pool,
    `SELECT id, ref_no, address, total, delivery_fee, payment_method, updated_at AS delivered_at
     FROM delivery_orders
     WHERE courier_id=$1 AND status='delivered'
       AND (updated_at AT TIME ZONE $2)::date = (NOW() AT TIME ZONE $2)::date
     ORDER BY updated_at DESC`,
    [courierId, timezone]
  )
  const sum = (list, key) => sumMoney(list.map((o) => o[key] ?? 0))
  return {
    orders,
    count: orders.length,
    total: sum(orders, 'total'),
    fees: sum(orders, 'delivery_fee'),
    by_method: Object.fromEntries(
      PAYMENT_METHODS.map((m) => [m, sum(orders.filter((o) => o.payment_method === m), 'total')])
    )
  }
}

// Shares the lock with status changes, so an order can't be taken by two
// couriers or handed over while its status is changing.
const changeCourier = (id, fn) =>
  withTransaction(async (db) => {
    await lockStock(db)
    const order = await getOrder(id, db)
    const courierId = await fn(order, db)
    if (courierId === order.courier_id) return order
    await db.query('UPDATE delivery_orders SET courier_id=$1 WHERE id=$2', [courierId, order.id])
    return getOrder(order.id, db)
  })

export const takeOrder = (id, courierId) =>
  changeCourier(id, (order) => {
    if (order.courier_id === courierId) return courierId // a repeated tap
    if (order.courier_id !== null)
      throw new DeliveryError(409, 'already_taken', 'Заказ уже взял другой курьер')
    if (order.status !== 'packed')
      throw new DeliveryError(409, 'not_available', 'Заказ больше не доступен')
    return courierId
  })

export const releaseOrder = (id, courierId) =>
  changeCourier(id, (order) => {
    if (order.courier_id !== courierId) throw notFound()
    if (order.status === 'delivering' || order.status === 'delivered')
      throw new DeliveryError(409, 'cannot_release', 'Заказ уже в пути. Обратитесь к менеджеру')
    return null
  })

/** A manager hands the order to a courier, or takes it back with null. */
export const assignCourier = (id, courierId) =>
  changeCourier(id, async (order, db) => {
    if (!['confirmed', 'packed', 'delivering'].includes(order.status))
      throw new DeliveryError(409, 'invalid_transition', 'Для этого заказа нельзя сменить курьера')
    if (courierId === null) {
      if (order.status === 'delivering')
        throw new DeliveryError(409, 'cannot_release', 'Заказ в пути: выберите другого курьера')
      return null
    }
    const courier =
      isId(courierId) &&
      (await rowOf(db, 'SELECT id FROM delivery_couriers WHERE id=$1 AND is_active', [courierId]))
    if (!courier) throw new DeliveryError(400, 'invalid_courier', 'Курьер не найден или отключён')
    return courier.id
  })
