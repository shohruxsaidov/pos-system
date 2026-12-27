<template>
  <section v-if="!lines.length" class="empty">
    <p>{{ t.emptyBasket }}</p>
    <button class="btn" @click="$emit('shop')">{{ t.toShop }}</button>
  </section>
  <section v-else class="stack">
    <ul class="card">
      <li v-for="l in lines" :key="l.product.id" class="row">
        <div class="grow">
          <div>{{ l.product.name }}</div>
          <div class="hint">{{ formatPrice(l.product.price) }} × {{ l.qty }} = {{ formatPrice(lineTotal(l)) }}</div>
        </div>
        <QtyControl :product="l.product" />
      </li>
    </ul>

    <div class="card">
      <div class="row">
        <div class="grow">
          <div class="hint">{{ t.addressTitle }}</div>
          <div><span v-if="address.lat !== null">📍 </span>{{ address.text }}</div>
        </div>
        <button class="link" @click="$emit('address')">{{ t.change }}</button>
      </div>
      <label class="row column">
        <span class="hint">{{ t.comment }}</span>
        <textarea v-model="comment" rows="2" maxlength="500" />
      </label>
    </div>

    <div class="card">
      <div class="row"><span>{{ t.goods }}</span><span>{{ formatPrice(subtotal) }}</span></div>
      <div class="row"><span>{{ t.delivery }}</span><span class="hint">{{ t.feeLater }}</span></div>
    </div>
    <p class="hint">{{ t.feeNote }}</p>
    <p class="hint">{{ t.payNote }}</p>

    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <button class="btn" :disabled="busy || !shop.is_open" @click="submit">
      {{ t.placeOrder }} · {{ formatPrice(subtotal) }}
    </button>
  </section>
</template>

<script>
let attempt = null // outside setup, so it survives switching tabs
</script>

<script setup>
import { ref } from 'vue'
import QtyControl from './QtyControl.vue'
import { api } from '../api.js'
import { errorText, formatPrice, t } from '../i18n.js'
import { address, clearBasket, lines, lineTotal, loadCatalog, loadProfile, shop, subtotal } from '../store.js'

const emit = defineEmits(['shop', 'address', 'ordered'])
const comment = ref('')
const error = ref('')
const busy = ref(false)
async function submit() {
  busy.value = true
  error.value = ''
  const order = {
    items: lines.value.map((l) => ({ product_id: l.product.id, qty: l.qty })),
    expected_subtotal: subtotal.value,
    address: address.text,
    lat: address.lat,
    lng: address.lng,
    comment: comment.value
  }
  // Sending the same order again after a lost response must not create a second
  // one, while an edited order must not be mistaken for the first.
  const key = JSON.stringify(order)
  if (attempt?.key !== key) attempt = { key, ref: crypto.randomUUID() }
  try {
    await api('POST', '/orders', { client_ref: attempt.ref, ...order })
    attempt = null
    clearBasket()
    emit('ordered')
    loadCatalog().catch(() => {})
  } catch (e) {
    error.value = errorText(e)
    if (['out_of_stock', 'price_changed'].includes(e.code)) await loadCatalog().catch(() => {})
    if (['closed', 'phone_required'].includes(e.code)) await loadProfile().catch(() => {})
  } finally {
    busy.value = false
  }
}
</script>
