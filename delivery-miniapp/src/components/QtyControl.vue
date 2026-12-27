<template>
  <button v-if="!qty" class="btn small" :disabled="!product.available" @click="change(1)">
    {{ product.available ? t.add : t.outOfStock }}
  </button>
  <div v-else class="qty">
    <button :aria-label="t.minus" @click="change(-1)">−</button>
    <span aria-live="polite">{{ qty }}</span>
    <button :aria-label="t.plus" :disabled="qty >= product.available" @click="change(1)">+</button>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { t } from '../i18n.js'
import { basket, setQty } from '../store.js'
import { haptic } from '../telegram.js'

const props = defineProps({ product: { type: Object, required: true } })
const qty = computed(() => basket[props.product.id] || 0)

function change(delta) {
  setQty(props.product, qty.value + delta)
  haptic()
}
</script>
