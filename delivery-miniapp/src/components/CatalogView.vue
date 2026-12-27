<template>
  <section>
    <div class="catalog-head">
      <input v-model="search" type="search" :placeholder="t.search" :aria-label="t.search" />
      <div v-if="categories.length > 1" class="chips">
        <button class="chip" :class="{ active: category === null }" @click="category = null">{{ t.all }}</button>
        <button v-for="c in categories" :key="c.id" class="chip" :class="{ active: category === c.id }"
          @click="category = c.id">{{ c.name }}</button>
      </div>
    </div>
    <p v-if="!found.length" class="empty">{{ t.noProducts }}</p>
    <ul class="products">
      <li v-for="p in found.slice(0, shown)" :key="p.id" class="product" :class="{ off: !p.available }">
        <img v-if="p.image_url" :src="p.image_url" alt="" loading="lazy" />
        <div class="product-name">{{ p.name }}</div>
        <div class="price">{{ formatPrice(p.price) }} <span class="hint">/ {{ p.unit }}</span></div>
        <div v-if="p.available && p.available <= 5" class="hint">{{ t.left(p.available) }}</div>
        <QtyControl :product="p" />
      </li>
    </ul>
    <div ref="sentinel" />
  </section>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import QtyControl from './QtyControl.vue'
import { formatPrice, t } from '../i18n.js'
import { categories, products } from '../store.js'

const PAGE = 40
const search = ref('')
const category = ref(null)
const shown = ref(PAGE)
const sentinel = ref(null)

const found = computed(() => {
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
  return products.value.filter((p) =>
    (category.value === null || p.category_id === category.value) &&
    words.every((w) => p.name.toLowerCase().includes(w)))
})
watch([search, category], () => { shown.value = PAGE })

// Render long catalogs in portions as the customer scrolls.
const observer = new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting || shown.value >= found.value.length) return
  shown.value += PAGE
  // Re-observe: no new event fires if the end is still in view.
  observer.unobserve(sentinel.value)
  requestAnimationFrame(() => sentinel.value && observer.observe(sentinel.value))
}, { rootMargin: '600px' })
onMounted(() => observer.observe(sentinel.value))
onUnmounted(() => observer.disconnect())
watch(found, () => {
  observer.unobserve(sentinel.value)
  observer.observe(sentinel.value)
}, { flush: 'post' })
</script>
