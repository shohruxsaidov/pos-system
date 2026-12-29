<template>
  <div class="thumb" :style="{ '--tint': category?.color || undefined }">
    <img v-if="product.image_url && !broken" :src="product.image_url" alt="" loading="lazy" @error="broken = true" />
    <span v-else aria-hidden="true">{{ product.name.trim()[0]?.toUpperCase() }}</span>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { categories } from '../store.js'

const props = defineProps({ product: { type: Object, required: true } })
const broken = ref(false)
watch(() => props.product.image_url, () => { broken.value = false })
const category = computed(() => categories.value.find((c) => c.id === props.product.category_id))
</script>
