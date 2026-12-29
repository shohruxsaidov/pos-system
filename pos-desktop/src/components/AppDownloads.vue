<template>
  <div class="app-downloads">
    <h3 class="section-title">Приложения для Android</h3>
    <p class="hint">
      Наведите камеру телефона на код и скачайте файл. Телефону нужен интернет. При установке Android может попросить
      разрешить установку из этого источника.
    </p>

    <p v-if="loading" class="hint">Загрузка…</p>
    <div v-else-if="error" class="error">
      <span>{{ error }}</span>
      <Button label="Повторить" icon="pi pi-refresh" class="p-button-secondary" @click="load" />
    </div>
    <p v-else-if="!apps.length" class="hint">В облаке пока нет приложений. Обновите pos-cloud.</p>

    <div v-else class="cards">
      <div v-for="app in apps" :key="app.id" class="card">
        <h4 class="name">{{ INFO[app.id]?.name || app.id }}</h4>
        <p class="hint">{{ INFO[app.id]?.about }}</p>
        <img :src="app.qr" :alt="`QR-код: ${INFO[app.id]?.name || app.id}`" width="240" height="240" />
        <span class="hint font-mono">v{{ app.version }} · {{ (app.size / 1024 / 1024).toFixed(1) }} МБ</span>
        <a class="link font-mono" :href="app.url">{{ app.url }}</a>
      </div>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import QRCode from 'qrcode'
import Button from 'primevue/button'
import { useApi } from '../composables/useApi.js'

const INFO = {
  'admin-pos': { name: 'POS для сотрудников', about: 'Продажи, приёмка, склад и доставка' },
  courier: { name: 'Курьер', about: 'Доставка заказов' }
}

const api = useApi()
const apps = ref([])
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    const list = await api.get('/api/delivery/apps')
    apps.value = await Promise.all(
      list.map(async (app) => ({ ...app, qr: await QRCode.toDataURL(app.url, { width: 480, margin: 2 }) }))
    )
  } catch (e) {
    error.value = e.message
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.app-downloads { display: flex; flex-direction: column; gap: 16px; padding: 16px 0; }
.section-title { font-size: 16px; font-weight: 700; color: var(--text-primary); }
.hint { max-width: 560px; margin: 0; font-size: 13px; color: var(--text-secondary); }
.error { display: flex; align-items: center; justify-content: space-between; gap: 16px; max-width: 560px; padding: 10px 14px; border-radius: 8px; background: var(--danger-bg); color: var(--danger); font-size: 14px; }
.cards { display: flex; flex-wrap: wrap; gap: 16px; }
.card { display: flex; flex-direction: column; align-items: center; gap: 10px; width: 300px; padding: 20px; border: 1px solid var(--border-default); border-radius: 12px; background: var(--bg-surface); text-align: center; }
.card img { border-radius: 12px; }
.name { margin: 0; font-size: 18px; font-weight: 700; color: var(--text-primary); }
.link { max-width: 100%; font-size: 12px; color: var(--text-accent); overflow-wrap: anywhere; }
</style>
