<template>
  <div class="delivery-view">
    <div class="view-header">
      <div>
        <h1 class="view-title">Доставка</h1>
        <p class="view-subtitle">Активных заказов: {{ activeCount }}</p>
      </div>
      <div class="header-actions">
        <IconField>
          <InputIcon class="pi pi-search" />
          <InputText v-model="search" placeholder="Номер, телефон, имя" @input="onSearch" />
        </IconField>
        <Button v-if="isManager" label="Курьеры" icon="pi pi-users" class="p-button-secondary"
          @click="showCouriers = true" />
      </div>
    </div>

    <div class="filter-tabs">
      <button v-for="tab in tabs" :key="tab.value" class="filter-tab" :class="{ active: filter === tab.value }"
        @click="setFilter(tab.value)">
        {{ tab.label }}
        <span v-if="tab.count" class="tab-count">{{ tab.count }}</span>
      </button>
    </div>

    <div class="card table-card">
      <DataTable :value="orders" :loading="loading" data-key="id" scrollable scroll-height="flex" lazy paginator
        :rows="PAGE_SIZE" :total-records="total" v-model:first="first" row-hover @page="load" @row-click="open($event.data.id)">
        <template #empty>
          <div class="empty">Заказов нет</div>
        </template>
        <Column header="Номер" style="width:190px">
          <template #body="{ data }"><span class="font-mono ref">{{ data.ref_no }}</span></template>
        </Column>
        <Column header="Клиент">
          <template #body="{ data }">
            <div>{{ data.customer_name }}</div>
            <div class="font-mono sub">{{ data.phone }}</div>
          </template>
        </Column>
        <Column header="Адрес">
          <template #body="{ data }"><div class="address-cell">{{ data.address }}</div></template>
        </Column>
        <Column header="Курьер" style="width:140px">
          <template #body="{ data }">{{ data.courier_name || '—' }}</template>
        </Column>
        <Column header="Итого" style="width:150px">
          <template #body="{ data }"><span class="font-mono">{{ formatPrice(data.total) }}</span></template>
        </Column>
        <Column header="Статус" style="width:140px">
          <template #body="{ data }">
            <Tag :value="STATUS[data.status].label" :severity="STATUS[data.status].severity" />
          </template>
        </Column>
        <Column header="Создан" style="width:130px">
          <template #body="{ data }"><span class="font-mono sub">{{ formatDate(data.created_at) }}</span></template>
        </Column>
      </DataTable>
    </div>

    <Drawer v-model:visible="showOrder" position="right" :header="order?.ref_no || 'Заказ'" style="width:520px">
      <div v-if="order" class="order-body">
        <div class="order-status">
          <Tag :value="STATUS[order.status].label" :severity="STATUS[order.status].severity" />
          <span v-if="order.payment_method" class="sub">Оплата: {{ methodLabel(order.payment_method) }}</span>
        </div>

        <section class="block">
          <div class="strong">{{ order.customer_name }}</div>
          <a class="font-mono link" :href="`tel:${order.phone}`">{{ order.phone }}</a>
          <div>{{ order.address }}</div>
          <a v-if="order.lat !== null" class="link" target="_blank" rel="noopener"
            :href="`https://maps.google.com/?q=${order.lat},${order.lng}`">
            <i class="pi pi-map-marker" /> Открыть на карте
          </a>
          <div v-if="order.comment" class="comment">{{ order.comment }}</div>
          <div v-if="order.cancel_reason" class="comment">Причина отмены: {{ order.cancel_reason }}</div>
        </section>

        <section v-if="canAssign || order.courier_name" class="block">
          <label class="field-label" for="order-courier">Курьер</label>
          <Select v-if="canAssign" input-id="order-courier" :model-value="order.courier_id" :options="courierOptions"
            option-label="name" option-value="id" placeholder="Возьмёт любой курьер" :loading="assigning"
            :disabled="assigning" :show-clear="order.courier_id !== null && order.status !== 'delivering'"
            empty-message="Курьеров пока нет" @update:model-value="assign" />
          <div v-else>{{ order.courier_name }}</div>
        </section>

        <section class="block">
          <div v-for="i in order.items" :key="i.id" class="line">
            <div class="line-name">
              {{ i.product_name }}
              <div class="font-mono sub">{{ i.qty }} {{ i.unit }} × {{ formatPrice(i.unit_price) }}</div>
            </div>
            <span class="font-mono">{{ formatPrice(i.subtotal) }}</span>
          </div>
          <div class="line totals"><span>Товары</span><span class="font-mono">{{ formatPrice(order.subtotal) }}</span></div>
          <div class="line">
            <span>Доставка</span>
            <span class="font-mono">{{ order.delivery_fee === null ? 'не указана' : formatPrice(order.delivery_fee) }}</span>
          </div>
          <div class="line strong"><span>Итого</span><span class="font-mono total">{{ formatPrice(order.total) }}</span></div>
        </section>

        <section class="block">
          <div v-for="e in order.events" :key="e.id" class="line sub">
            <span>{{ STATUS[e.to_status].label }} · {{ e.actor_type === 'customer' ? 'клиент' : e.actor_name }}</span>
            <span class="font-mono">{{ formatDate(e.created_at) }}</span>
          </div>
        </section>
      </div>

      <template #footer>
        <div v-if="order?.allowed_statuses.length" class="order-actions">
          <Button v-if="nextStatus" class="touch-lg" :label="STATUS[nextStatus].action" @click="start(nextStatus)" />
          <div class="action-row">
            <Button v-for="s in otherStatuses" :key="s" class="p-button-secondary" :label="STATUS[s].action"
              @click="start(s)" />
            <Button v-if="order.allowed_statuses.includes('cancelled')" class="p-button-danger" label="Отменить"
              @click="start('cancelled')" />
          </div>
        </div>
      </template>
    </Drawer>

    <CouriersDialog v-model:visible="showCouriers" @changed="loadCouriers" />

    <Dialog v-model:visible="showAction" modal :header="target ? STATUS[target].action : ''" :style="{ width: '440px' }">
      <form id="delivery-action" class="action-form" @submit.prevent="submit">
        <div v-if="needsFee" class="field-group">
          <label class="field-label" for="delivery-fee">Стоимость доставки</label>
          <InputText id="delivery-fee" v-model="fee" type="number" min="0" step="any" placeholder="0 — бесплатно" autofocus />
          <div class="line strong">
            <span>Итого для клиента</span>
            <span class="font-mono">{{ formatPrice(order.subtotal + (Number(fee) || 0)) }}</span>
          </div>
        </div>
        <div v-if="target === 'delivered'" class="field-group">
          <label class="field-label">Способ оплаты</label>
          <SelectButton v-model="method" :options="METHODS" option-label="label" option-value="value" />
        </div>
        <div v-if="target === 'cancelled'" class="field-group">
          <label class="field-label" for="cancel-reason">Причина (увидит клиент)</label>
          <InputText id="cancel-reason" v-model="reason" maxlength="300" placeholder="Необязательно" />
        </div>
      </form>
      <template #footer>
        <Button label="Назад" class="p-button-secondary" @click="showAction = false" />
        <Button type="submit" form="delivery-action" :label="target ? STATUS[target].action : ''" :loading="saving"
          :disabled="!canSubmit" :class="{ 'p-button-danger': target === 'cancelled' }" style="flex:1" />
      </template>
    </Dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useApi } from '../composables/useApi.js'
import { useSessionStore } from '../stores/session.js'
import { useStatusStore } from '../stores/status.js'
import { useToast } from 'primevue/usetoast'
import CouriersDialog from '../components/CouriersDialog.vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Drawer from 'primevue/drawer'
import IconField from 'primevue/iconfield'
import InputIcon from 'primevue/inputicon'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import Tag from 'primevue/tag'

const PAGE_SIZE = 50
const STATUS = {
  created: { label: 'Новый', severity: 'warn' },
  confirmed: { label: 'Подтверждён', severity: 'info', action: 'Подтвердить' },
  packed: { label: 'Собран', severity: 'info', action: 'Собран' },
  delivering: { label: 'В пути', severity: 'info', action: 'Передан в доставку' },
  delivered: { label: 'Доставлен', severity: 'success', action: 'Доставлен' },
  cancelled: { label: 'Отменён', severity: 'danger', action: 'Отменить заказ' }
}
const METHODS = [
  { label: 'Наличные', value: 'cash' },
  { label: 'Uzcard', value: 'uzcard' },
  { label: 'Humo', value: 'humo' }
]
const methodLabel = (m) => METHODS.find((x) => x.value === m)?.label || m

const api = useApi()
const toast = useToast()
const status = useStatusStore()

const orders = ref([])
const counts = ref({})
const total = ref(0)
const first = ref(0)
const loading = ref(false)
const search = ref('')
const filter = ref('active')

const order = ref(null)
const showOrder = ref(false)
const showAction = ref(false)
const target = ref(null)
const fee = ref('')
const method = ref(null)
const reason = ref('')
const saving = ref(false)

const activeCount = computed(() =>
  ['created', 'confirmed', 'packed', 'delivering'].reduce((n, s) => n + (counts.value[s] || 0), 0))
const tabs = computed(() => [
  { value: 'active', label: 'Активные', count: activeCount.value },
  ...['created', 'confirmed', 'packed', 'delivering'].map((s) => ({
    value: s, label: STATUS[s].label, count: counts.value[s]
  })),
  { value: 'delivered', label: 'Доставленные' },
  { value: 'cancelled', label: 'Отменённые' },
  { value: 'all', label: 'Все' }
])

const nextStatus = computed(() => order.value?.allowed_statuses.find((s) => s !== 'cancelled'))
const otherStatuses = computed(() =>
  (order.value?.allowed_statuses || []).filter((s) => s !== 'cancelled' && s !== nextStatus.value))
const needsFee = computed(() => order.value?.status === 'created' && target.value !== 'cancelled')
const canSubmit = computed(() =>
  (!needsFee.value || (fee.value !== '' && Number(fee.value) >= 0)) &&
  (target.value !== 'delivered' || !!method.value))

// ── Couriers ──
const session = useSessionStore()
const isManager = computed(() => ['admin', 'manager'].includes(session.user?.role))
const showCouriers = ref(false)
const couriers = ref([])
const assigning = ref(false)
const canAssign = computed(() =>
  isManager.value && ['confirmed', 'packed', 'delivering'].includes(order.value?.status))
// The current courier stays listed even if switched off since.
const courierOptions = computed(() =>
  couriers.value.filter((c) => c.is_active || c.id === order.value?.courier_id))

async function loadCouriers() {
  if (!isManager.value) return
  try {
    couriers.value = await api.get('/api/delivery/couriers')
  } catch { /* the orders request reports the same problem */ }
}

async function assign(courierId) {
  const { id } = order.value
  assigning.value = true
  try {
    const { courier_name } = await api.put(`/api/delivery/orders/${id}/courier`, { courier_id: courierId ?? null })
    toast.add({ severity: 'success', summary: courier_name ? `Курьер: ${courier_name}` : 'Курьер снят', life: 2000 })
  } catch (e) { showError(e) } finally {
    assigning.value = false
  }
  if (showOrder.value && order.value?.id === id) await open(id)
  load()
}

const showError = (e) => toast.add({ severity: 'error', summary: 'Ошибка', detail: e.message, life: 5000 })

let loadId = 0
async function load() {
  const id = ++loadId
  loading.value = true
  try {
    const params = new URLSearchParams({
      status: filter.value, page: first.value / PAGE_SIZE + 1, limit: PAGE_SIZE
    })
    if (search.value.trim()) params.set('search', search.value.trim())
    const res = await api.get(`/api/delivery/orders?${params}`)
    if (id !== loadId) return // a newer request is on its way
    orders.value = res.data
    counts.value = res.counts
    total.value = res.total
  } catch (e) {
    showError(e)
  } finally {
    if (id === loadId) loading.value = false
  }
}

function setFilter(value) {
  filter.value = value
  first.value = 0
  load()
}

let searchTimer
function onSearch() {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { first.value = 0; load() }, 300)
}

async function open(id) {
  try {
    order.value = await api.get(`/api/delivery/orders/${id}`)
    showOrder.value = true
  } catch (e) { showError(e) }
}

function start(s) {
  target.value = s
  fee.value = ''
  method.value = null
  reason.value = ''
  // Simple steps need no extra input, so apply them straight away.
  if (needsFee.value || ['delivered', 'cancelled'].includes(s)) showAction.value = true
  else submit()
}

async function submit() {
  if (saving.value || !canSubmit.value) return
  saving.value = true
  const id = order.value.id
  try {
    order.value = await api.post(`/api/delivery/orders/${id}/status`, {
      status: target.value,
      delivery_fee: needsFee.value ? Number(fee.value) : undefined,
      payment_method: method.value || undefined,
      reason: reason.value || undefined
    })
    showAction.value = false
    toast.add({ severity: 'success', summary: STATUS[order.value.status].label, detail: order.value.ref_no, life: 2000 })
  } catch (e) {
    showError(e)
    open(id) // someone else may have changed the order
  } finally {
    saving.value = false
  }
  load()
}

// Orders also change from phones, the staff chat and by customers.
watch(() => status.deliveryEvent, (event) => {
  if (saving.value) return
  load()
  if (showOrder.value && !showAction.value && order.value?.id === event?.id) open(event.id)
})

function formatPrice(n) {
  const [int, dec] = parseFloat(n || 0).toFixed(2).split('.')
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0') + '.' + dec
}

function formatDate(d) {
  return new Date(d).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

onMounted(() => {
  load()
  loadCouriers()
})
</script>

<style scoped>
.delivery-view { padding: 20px; display: flex; flex-direction: column; height: 100%; gap: 15px; }
.view-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.view-title { font-size: 24px; font-weight: 800; color: var(--text-primary); }
.view-subtitle { font-size: 13px; color: var(--text-secondary); margin-top: 2px; }

.header-actions { display: flex; align-items: center; gap: 10px; }

.filter-tabs { display: flex; gap: 8px; flex-wrap: wrap; }
.filter-tab {
  display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 8px 18px; border-radius: 22px;
  background: var(--bg-input); border: 1px solid var(--border-default); color: var(--text-secondary);
  font: 600 13px var(--font-sans); cursor: pointer;
}
.filter-tab.active { background: var(--accent-glow); color: var(--text-accent); border-color: var(--accent-1); }
.tab-count { background: var(--bg-surface); border-radius: 10px; padding: 2px 7px; font-size: 11px; }

.table-card { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
.table-card :deep(.p-datatable-tbody > tr) { cursor: pointer; }
.empty { padding: 48px; text-align: center; color: var(--text-secondary); }
.address-cell { max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ref { color: var(--text-accent); font-size: 13px; }
.sub { font-size: 12px; color: var(--text-secondary); }
.strong { font-weight: 700; }
.link { color: var(--text-accent); text-decoration: none; }

.order-body { display: flex; flex-direction: column; gap: 14px; color: var(--text-primary); }
.order-status { display: flex; align-items: center; gap: 12px; }
.block { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; background: var(--bg-surface); border-radius: 12px; overflow-wrap: anywhere; }
.comment { padding: 8px 12px; background: var(--warning-bg); color: var(--warning); border-radius: 8px; }
.line { display: flex; justify-content: space-between; gap: 12px; }
.line > .font-mono { white-space: nowrap; }
.totals { border-top: 1px solid var(--border-default); padding-top: 10px; }
.total { font-size: 18px; color: var(--text-accent); }

.order-actions { display: flex; flex-direction: column; gap: 10px; }
.action-row { display: flex; flex-wrap: wrap; gap: 8px; }
.action-row > * { flex: 1 1 auto; }
.action-form, .field-group { display: flex; flex-direction: column; gap: 10px; }
.field-label { font-size: 12px; font-weight: 600; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.05em; }
</style>
