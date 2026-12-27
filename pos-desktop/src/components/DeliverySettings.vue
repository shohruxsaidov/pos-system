<template>
  <div class="delivery-settings">
    <h3 class="section-title">Подключение к pos-cloud</h3>
    <span class="field-hint">Заказы, клиенты и бот доставки работают в облаке. Сюда же отправляются продажи для отчётов.</span>
    <div class="field-group">
      <label class="field-label">Адрес облака</label>
      <InputText v-model="cloudForm.url" class="w-field" placeholder="https://ваш-домен" />
    </div>
    <div class="field-group">
      <label class="field-label">Ключ API</label>
      <InputText v-model="cloudForm.api_key" type="password" autocomplete="new-password" class="w-field"
        :placeholder="cloud.api_key_set ? 'Ключ сохранён. Введите новый для замены' : 'API_KEY из настроек pos-cloud'" />
    </div>
    <div class="bot-status" :class="cloudState.type">{{ cloudState.text }}</div>
    <div class="actions-row">
      <Button label="Подключить" :loading="connecting" :disabled="!cloudForm.url" @click="connect" />
    </div>
  </div>

  <div v-if="loaded" class="delivery-settings">
    <h3 class="section-title">Магазин и бот</h3>
    <div class="field-group">
      <label class="field-label">Принимать заказы</label>
      <ToggleSwitch v-model="form.enabled" />
      <span class="field-hint">Когда выключено, клиенты не могут оформить заказ, а бот доставки остановлен.</span>
    </div>

    <div class="field-row">
      <div class="field-group">
        <label class="field-label">Открытие</label>
        <InputText v-model="form.open_time" placeholder="09:00" style="width:140px" />
      </div>
      <div class="field-group">
        <label class="field-label">Закрытие</label>
        <InputText v-model="form.close_time" placeholder="21:00" style="width:140px" />
      </div>
    </div>
    <span class="field-hint">Время этого магазина. Одинаковое время — круглосуточно.</span>

    <div class="field-group">
      <label class="field-label">Склад доставки</label>
      <Select v-model="form.warehouse_id" :options="warehouses" option-label="name" option-value="id" class="w-field" />
      <span class="field-hint">Остатки этого склада видят клиенты, с него списывается товар.</span>
    </div>

    <div class="field-group">
      <label class="field-label">Токен бота доставки</label>
      <InputText v-model="form.bot_token" type="password" autocomplete="new-password" class="w-field"
        :placeholder="saved.bot_token_set ? 'Токен сохранён. Введите новый для замены' : '123456:ABCdef...'" />
      <span class="field-hint">Отдельный бот из @BotFather, не бот владельца.</span>
    </div>

    <div class="field-group">
      <label class="field-label">ID чата сотрудников</label>
      <InputText v-model="form.staff_chat_id" class="w-field" placeholder="-100123456789" />
      <span class="field-hint">
        Добавьте бота в группу и отправьте /id — он ответит ID чата и вашим Telegram ID.
        Telegram ID сотрудника указывается во вкладке «Пользователи».
      </span>
    </div>

    <div class="bot-status" :class="botState.type">{{ botState.text }}</div>
    <div v-if="!saved.app_url" class="bot-status">
      Мини-приложение откроется у клиентов после подключения облака по https:// и сохранения этих настроек.
    </div>

    <div class="actions-row">
      <Button label="Сохранить настройки" :loading="saving" @click="save" />
      <Button label="Проверить бота" class="p-button-secondary" @click="refreshStatus" />
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { useApi } from '../composables/useApi.js'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import ToggleSwitch from 'primevue/toggleswitch'

defineProps({ warehouses: { type: Array, default: () => [] } })

const api = useApi()
const toast = useToast()
const saved = ref({})
const form = ref({})
const saving = ref(false)
const loaded = ref(false)

const cloud = ref({})
const cloudForm = ref({ url: '', api_key: '' })
const connecting = ref(false)

const cloudState = computed(() => {
  const { url, connected, error } = cloud.value
  if (!url) return { type: '', text: 'Облако не подключено' }
  if (error) return { type: 'error', text: error }
  if (connected) return { type: 'ok', text: 'Облако подключено' }
  return { type: '', text: 'Подключение…' }
})

const botState = computed(() => {
  const { enabled, bot_token_set, bot } = saved.value
  if (bot?.error) return { type: 'error', text: `Ошибка бота: ${bot.error}` }
  if (bot?.running) return { type: 'ok', text: `Бот работает: @${bot.username}` }
  if (!bot_token_set) return { type: '', text: 'Токен бота не указан' }
  return { type: '', text: enabled ? 'Бот запускается…' : 'Бот остановлен' }
})

function apply(data) {
  saved.value = data
  const { enabled, open_time, close_time, warehouse_id, staff_chat_id } = data
  form.value = { enabled, open_time, close_time, warehouse_id, staff_chat_id, bot_token: '' }
  loaded.value = true
}

const showError = (e) => toast.add({ severity: 'error', summary: 'Ошибка', detail: e.message, life: 4000 })

async function refreshStatus() {
  try {
    saved.value = await api.get('/api/delivery/settings')
  } catch (e) { showError(e) }
}

async function save() {
  saving.value = true
  try {
    apply(await api.put('/api/delivery/settings', form.value))
    toast.add({ severity: 'success', summary: 'Настройки сохранены', life: 2000 })
    setTimeout(refreshStatus, 2000) // the bot reconnects in the background
  } catch (e) { showError(e) } finally {
    saving.value = false
  }
}

function applyCloud(data) {
  cloud.value = data
  cloudForm.value = { url: data.url, api_key: '' }
}

async function connect() {
  connecting.value = true
  try {
    applyCloud(await api.put('/api/delivery/cloud', cloudForm.value))
    apply(await api.get('/api/delivery/settings'))
    toast.add({ severity: 'success', summary: 'Облако подключено', life: 2000 })
  } catch (e) { showError(e) } finally {
    connecting.value = false
  }
}

onMounted(async () => {
  try {
    applyCloud(await api.get('/api/delivery/cloud'))
    if (cloud.value.url) apply(await api.get('/api/delivery/settings'))
  } catch (e) { showError(e) }
})
</script>

<style scoped>
.delivery-settings { display: flex; flex-direction: column; gap: 16px; padding: 16px 0; max-width: 560px; }
.section-title { font-size: 16px; font-weight: 700; color: var(--text-primary); }
.field-group { display: flex; flex-direction: column; gap: 6px; }
.field-row { display: flex; gap: 16px; }
.field-label { font-size: 12px; font-weight: 600; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.05em; }
.field-hint { font-size: 13px; color: var(--text-secondary); }
.w-field { width: 380px; }
.actions-row { display: flex; gap: 10px; }
.bot-status { padding: 10px 14px; border-radius: 8px; font-size: 14px; background: var(--bg-surface); color: var(--text-secondary); }
.bot-status.ok { background: var(--success-bg); color: var(--success); }
.bot-status.error { background: var(--danger-bg); color: var(--danger); }
</style>
