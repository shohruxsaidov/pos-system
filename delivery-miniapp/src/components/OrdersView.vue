<template>
  <section class="stack">
    <h1 v-if="!orders || orders.length">{{ t.orders }}</h1>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <div v-if="!orders && !error" class="empty"><span class="spinner" /></div>
    <div v-if="orders && !orders.length" class="empty">
      <span class="medallion"><AppIcon name="orders" /></span>
      <h1>{{ t.noOrders }}</h1>
    </div>
    <article v-for="o in orders || []" :key="o.id" class="card order">
      <div class="row">
        <div class="grow">
          <strong>{{ o.ref_no }}</strong>
          <div class="hint">{{ formatDate(o.created_at) }}</div>
        </div>
        <span class="badge" :class="o.status">{{ t.status[o.status] }}</span>
      </div>
      <div v-if="o.status !== 'cancelled'" class="progress" aria-hidden="true">
        <span v-for="(s, i) in STEPS" :key="s"
          :class="{ done: i <= STEPS.indexOf(o.status), now: s === o.status }"><AppIcon :name="STEP_ICONS[i]" /></span>
      </div>
      <details>
        <summary class="row">
          <span>{{ t.total }}</span>
          <span class="sum"><PriceText :value="o.total" /><AppIcon name="chevron" /></span>
        </summary>
        <div v-for="i in o.items" :key="i.product_id" class="row">
          <span class="grow">{{ i.name }} <span class="hint">× {{ i.qty }}</span></span>
          <span>{{ formatPrice(i.subtotal) }}</span>
        </div>
        <div class="row">
          <span>{{ t.delivery }}</span>
          <span>{{ o.delivery_fee === null ? t.feeLater : formatPrice(o.delivery_fee) }}</span>
        </div>
        <div class="row hint">{{ o.address }}</div>
      </details>
      <button v-if="o.can_cancel" class="btn danger" :disabled="busy" @click="cancel(o)">{{ t.cancel }}</button>
    </article>
  </section>
</template>

<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import PriceText from './PriceText.vue'
import { api } from '../api.js'
import { errorText, formatPrice, lang, t } from '../i18n.js'
import { confirmDialog } from '../telegram.js'

const STEPS = ['created', 'confirmed', 'packed', 'delivering', 'delivered']
const STEP_ICONS = ['orders', 'check', 'bag', 'truck', 'home']
const orders = ref(null)
const error = ref('')
const busy = ref(false)

async function load() {
  if (busy.value || document.hidden) return
  try {
    const data = await api('GET', '/orders')
    if (busy.value) return // a cancellation started meanwhile; this is stale
    orders.value = data
    error.value = ''
  } catch (e) {
    error.value = errorText(e)
  }
}

async function cancel(order) {
  if (!(await confirmDialog(t.value.cancelConfirm))) return
  busy.value = true
  let failure = ''
  try {
    await api('POST', `/orders/${order.id}/cancel`, {})
  } catch (e) {
    failure = errorText(e)
  }
  busy.value = false
  await load()
  if (failure) error.value = failure
}

const formatDate = (d) => new Date(d).toLocaleString(lang.value === 'ru' ? 'ru-RU' : 'uz-UZ', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
})

let timer
onMounted(() => {
  load()
  timer = setInterval(load, 15000)
  document.addEventListener('visibilitychange', load)
})
onUnmounted(() => {
  clearInterval(timer)
  document.removeEventListener('visibilitychange', load)
})
</script>
