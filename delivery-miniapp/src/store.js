import { computed, reactive, ref, watch } from 'vue'
import { api } from './api.js'
import { lang } from './i18n.js'

const STORAGE_KEY = 'delivery_draft'
function readDraft() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}
  } catch {
    return {}
  }
}
const draft = readDraft()

export const customer = ref(null)
export const shop = ref(null)
export const products = ref([])
export const categories = ref([])
export const basket = reactive(draft.basket || {}) // { [productId]: qty }
export const address = reactive(draft.address || { text: '', lat: null, lng: null })

watch([basket, address], () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ basket, address }))
  } catch { /* storage is full or disabled: the draft just isn't kept */ }
})

const byId = computed(() => new Map(products.value.map((p) => [p.id, p])))
export const lines = computed(() =>
  Object.entries(basket)
    .map(([id, qty]) => ({ product: byId.value.get(Number(id)), qty }))
    .filter((l) => l.product)
)
// Whole cents, matching the server's rounding of each line
export const lineTotal = (l) => Math.round(Number((l.product.price * l.qty * 100).toPrecision(12))) / 100
export const subtotal = computed(() =>
  Math.round(lines.value.reduce((s, l) => s + lineTotal(l), 0) * 100) / 100
)
export const itemCount = computed(() => lines.value.reduce((s, l) => s + l.qty, 0))

export function setQty(product, qty) {
  const next = Math.min(Math.max(0, qty), product.available)
  if (next) basket[product.id] = next
  else delete basket[product.id]
}

export function clearBasket() {
  for (const id of Object.keys(basket)) delete basket[id]
}

export async function loadProfile() {
  const data = await api('GET', '/me')
  customer.value = data.customer
  shop.value = data.shop
  lang.value = data.customer.lang
  if (!address.text && data.customer.address) {
    const { address: text, lat, lng } = data.customer
    Object.assign(address, { text, lat, lng })
  }
}

/** Loads products and trims the basket to what is still available. */
export async function loadCatalog() {
  const data = await api('GET', '/catalog')
  categories.value = data.categories
  products.value = data.products
  for (const [id, qty] of Object.entries(basket)) {
    const p = byId.value.get(Number(id))
    if (p) setQty(p, qty)
    else delete basket[id]
  }
}
