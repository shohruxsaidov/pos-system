<template>
  <p v-if="!tg?.initData" class="empty">{{ t.openInTelegram }}</p>
  <div v-else-if="loadError" class="empty">
    <p>{{ loadError }}</p>
    <button class="btn" @click="load">{{ t.retry }}</button>
  </div>
  <div v-else-if="!ready" class="empty"><span class="spinner" /></div>
  <template v-else>
    <header>
      <div class="brand">
        <strong>{{ shop.name || t.shop }}</strong>
        <span class="hours" :class="{ closed: !shop.is_open }">{{ hours }}</span>
      </div>
      <div class="langs">
        <button v-for="l in ['uz', 'ru']" :key="l" :class="{ active: lang === l }" :aria-pressed="lang === l" @click="setLang(l)">
          {{ l === 'uz' ? 'O‘z' : 'Ру' }}
        </button>
      </div>
      <button v-if="showNav && tab === 'shop'" class="deliver-to" @click="editingAddress = true">
        <AppIcon name="pin" />
        <span class="grow"><small>{{ t.addressTitle }}</small><b>{{ address.text }}</b></span>
        <AppIcon name="chevron" />
      </button>
    </header>
    <main>
      <PhoneStep v-if="!customer.phone" />
      <AddressStep v-else-if="!address.text || editingAddress" @done="editingAddress = false" />
      <template v-else>
        <p v-if="!shop.is_open && tab !== 'orders'" class="notice">
          {{ shop.enabled ? t.closed(shop.open_time, shop.close_time) : t.paused }}
        </p>
        <p v-if="justOrdered && tab === 'orders'" class="notice success" role="status">{{ t.ordered }}</p>
        <KeepAlive include="CatalogView">
          <CatalogView v-if="tab === 'shop'" />
          <BasketView v-else-if="tab === 'basket'" @shop="go('shop')" @address="editingAddress = true"
            @ordered="onOrdered" />
          <OrdersView v-else />
        </KeepAlive>
      </template>
    </main>
    <nav v-if="showNav">
      <button v-for="x in ['shop', 'basket', 'orders']" :key="x" :class="[x, { active: tab === x }]"
        :aria-current="tab === x ? 'page' : undefined" @click="go(x)">
        <span class="icon"><AppIcon :name="x" /><b v-if="x === 'basket' && itemCount">{{ itemCount }}</b></span>
        {{ t[x] }}
      </button>
    </nav>
  </template>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import AppIcon from './components/AppIcon.vue'
import PhoneStep from './components/PhoneStep.vue'
import AddressStep from './components/AddressStep.vue'
import CatalogView from './components/CatalogView.vue'
import BasketView from './components/BasketView.vue'
import OrdersView from './components/OrdersView.vue'
import { api } from './api.js'
import { errorText, lang, t } from './i18n.js'
import { address, customer, itemCount, loadCatalog, loadProfile, shop } from './store.js'
import { tg } from './telegram.js'

const ready = ref(false)
const loadError = ref('')
const tab = ref('shop')
const editingAddress = ref(false)
const justOrdered = ref(false)
const showNav = computed(() => customer.value?.phone && address.text && !editingAddress.value)
const hours = computed(() => {
  const { is_open, open_time, close_time } = shop.value
  if (!is_open) return t.value.closedNow
  return open_time === close_time ? t.value.openNow : t.value.openUntil(close_time) // equal: round the clock
})

async function load() {
  loadError.value = ''
  try {
    await Promise.all([loadProfile(), loadCatalog()])
    ready.value = true
  } catch (e) {
    loadError.value = errorText(e)
  }
}

function go(to) {
  tab.value = to
  justOrdered.value = false
  window.scrollTo(0, 0)
}

function onOrdered() {
  go('orders')
  justOrdered.value = true
}

function setLang(l) {
  lang.value = l
  api('PUT', '/me', { lang: l }).catch(() => {}) // also sets the bot's language
}

watch(lang, (l) => { document.documentElement.lang = l }, { immediate: true })

const canGoBack = computed(() => ready.value && (editingAddress.value || tab.value !== 'shop'))
function back() {
  if (editingAddress.value) editingAddress.value = false
  else go('shop')
}
watch(canGoBack, (can) => {
  if (tg?.isVersionAtLeast('6.1')) tg.BackButton[can ? 'show' : 'hide']()
})

// Prices, stock and opening hours may change while the app is in background.
function refresh() {
  if (document.hidden || !ready.value) return
  loadProfile().catch(() => {})
  loadCatalog().catch(() => {})
}

onMounted(() => {
  if (!tg?.initData) return
  tg.ready()
  tg.expand()
  if (tg.isVersionAtLeast('6.1')) tg.BackButton.onClick(back)
  if (tg.initDataUnsafe?.user?.language_code === 'ru') lang.value = 'ru'
  document.addEventListener('visibilitychange', refresh)
  load()
})
onUnmounted(() => document.removeEventListener('visibilitychange', refresh))
</script>
