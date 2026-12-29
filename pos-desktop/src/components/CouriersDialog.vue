<template>
  <Dialog v-model:visible="visible" modal :header="title" :style="{ width: '620px' }" @show="load">
    <!-- Sign-in code -->
    <div v-if="login" class="login">
      <img v-if="qr" :src="qr" alt="QR-код для входа" width="260" height="260" />
      <p>Откройте приложение курьера и отсканируйте код.</p>
      <div class="manual">
        <span class="sub">Или введите вручную</span>
        <span class="font-mono">{{ login.server }}</span>
        <strong class="font-mono code">{{ login.code.slice(0, 5) }}-{{ login.code.slice(5) }}</strong>
      </div>
      <p class="sub">Код одноразовый и действует 24 часа. После входа прежний телефон курьера отключится.</p>
      <p v-if="!login.server.startsWith('https://')" class="error">
        Приложение работает только по https://. Измените адрес облака в настройках доставки.
      </p>
    </div>

    <!-- Add or edit -->
    <form v-else-if="form" id="courier-form" class="form" @submit.prevent="save">
      <div class="field-group">
        <label class="field-label" for="courier-name">Имя</label>
        <InputText id="courier-name" v-model="form.name" maxlength="100" autofocus />
      </div>
      <div class="field-group">
        <label class="field-label" for="courier-phone">Телефон</label>
        <InputText id="courier-phone" v-model="form.phone" inputmode="tel" placeholder="+998 90 123-45-67" />
      </div>
      <div v-if="form.id" class="toggle-row">
        <ToggleSwitch v-model="form.is_active" input-id="courier-active" />
        <label for="courier-active">Работает
          <span class="sub">Если выключить, приложение на телефоне сразу выйдет из аккаунта</span>
        </label>
      </div>
      <p v-if="form.id && !form.is_active && form.active_orders" class="error">
        У курьера есть незавершённые заказы: {{ form.active_orders }}. Передайте их другому курьеру.
      </p>
    </form>

    <!-- List -->
    <div v-else class="list">
      <div v-for="c in couriers" :key="c.id" class="courier" :class="{ off: !c.is_active }">
        <div class="grow">
          <div class="name">{{ c.name }}</div>
          <div class="sub">
            <span v-if="c.phone" class="font-mono">{{ c.phone }} · </span>{{ stateText(c) }}
          </div>
        </div>
        <Button v-if="c.is_active" label="Код входа" icon="pi pi-qrcode" class="p-button-secondary"
          :disabled="busy" @click="showCode(c)" />
        <Button icon="pi pi-pencil" class="p-button-secondary" :aria-label="`Изменить: ${c.name}`" @click="edit(c)" />
      </div>
      <p v-if="!couriers.length" class="empty">{{ loading ? 'Загрузка…' : 'Добавьте курьера, чтобы он мог войти в приложение' }}</p>
    </div>

    <template #footer>
      <Button v-if="login || form" label="Назад" class="p-button-secondary" @click="back" />
      <Button v-if="login" label="Готово" style="flex:1" @click="back" />
      <Button v-else-if="form" type="submit" form="courier-form" label="Сохранить" style="flex:1" :loading="busy"
        :disabled="!form.name.trim()" />
      <Button v-else label="Добавить курьера" icon="pi pi-plus" style="flex:1" @click="edit()" />
    </template>
  </Dialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import QRCode from 'qrcode'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import ToggleSwitch from 'primevue/toggleswitch'
import { useApi } from '../composables/useApi.js'

const visible = defineModel('visible', { type: Boolean, default: false })
const emit = defineEmits(['changed'])

const api = useApi()
const toast = useToast()
const couriers = ref([])
const loading = ref(false)
const busy = ref(false)
const form = ref(null)
const login = ref(null)
const qr = ref('')

const title = computed(() => {
  if (login.value) return `Вход для курьера: ${login.value.name}`
  if (form.value) return form.value.id ? 'Изменить курьера' : 'Новый курьер'
  return 'Курьеры'
})

const showError = (e) => toast.add({ severity: 'error', summary: 'Ошибка', detail: e.message, life: 5000 })

function stateText(c) {
  if (!c.is_active) return 'отключён'
  if (!c.signed_in) return 'ещё не вошёл в приложение'
  return c.active_orders ? `заказов в работе: ${c.active_orders}` : 'свободен'
}

function back() {
  form.value = login.value = null
  load()
}

async function load() {
  form.value = login.value = null
  loading.value = true
  try {
    couriers.value = await api.get('/api/delivery/couriers')
  } catch (e) { showError(e) } finally {
    loading.value = false
  }
}

function edit(c) {
  form.value = c ? { ...c, phone: c.phone || '' } : { name: '', phone: '' }
}

async function showCode(c) {
  busy.value = true
  try {
    const data = await api.post(`/api/delivery/couriers/${c.id}/login-code`, {})
    qr.value = await QRCode.toDataURL(data.login_url, { width: 520, margin: 2 })
    login.value = { ...data, name: c.name }
  } catch (e) { showError(e) } finally {
    busy.value = false
  }
}

async function save() {
  busy.value = true
  try {
    const { id, name, phone, is_active } = form.value
    const saved = id
      ? await api.put(`/api/delivery/couriers/${id}`, { name, phone, is_active })
      : await api.post('/api/delivery/couriers', { name, phone })
    emit('changed')
    if (id) back()
    else {
      form.value = null
      await showCode(saved) // a new courier's next step is signing in
    }
  } catch (e) { showError(e) } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.list, .form { display: flex; flex-direction: column; min-height: 240px; }
.form { gap: 16px; }
.courier { display: flex; align-items: center; gap: 10px; min-height: 76px; padding: 8px 4px; border-bottom: 1px solid var(--border-subtle); }
.courier.off .grow { opacity: .55; }
.grow { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.name { font-weight: 600; color: var(--text-primary); }
.sub { font-size: 13px; color: var(--text-secondary); }
.empty { padding: 48px 16px; text-align: center; color: var(--text-secondary); }
.error { padding: 10px 14px; border-radius: 8px; background: var(--danger-bg); color: var(--danger); font-size: 14px; }
.field-group { display: flex; flex-direction: column; gap: 6px; }
.field-label { font-size: 12px; font-weight: 600; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.05em; }
.toggle-row { display: flex; align-items: center; gap: 14px; color: var(--text-primary); }
.toggle-row .sub { display: block; }
.login { display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; color: var(--text-primary); }
.login img { border-radius: 12px; }
.manual { display: flex; flex-direction: column; gap: 4px; overflow-wrap: anywhere; }
.code { font-size: 24px; letter-spacing: 2px; color: var(--text-accent); }
</style>
