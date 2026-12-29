<template>
  <span v-if="!qty && !product.available" class="sold-out">{{ t.outOfStock }}</span>
  <button v-else-if="!qty" class="add" :aria-label="`${t.add}: ${product.name}`" @click="change(1)">
    <AppIcon name="plus" />
  </button>
  <div v-else class="qty">
    <button :aria-label="t.minus" @click="change(-1)"><AppIcon name="minus" /></button>
    <span aria-live="polite">{{ qty }}</span>
    <button :aria-label="t.plus" :disabled="qty >= product.available" @click="change(1)"><AppIcon name="plus" /></button>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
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
