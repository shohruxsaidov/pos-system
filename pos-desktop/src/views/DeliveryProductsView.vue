<template>
  <div class="delivery-products">
    <div class="view-header">
      <div>
        <h1 class="view-title">Товары доставки</h1>
        <p class="view-subtitle">Клиенты видят в Telegram: {{ products.length }}</p>
      </div>
      <div class="header-actions">
        <IconField>
          <InputIcon class="pi pi-search" />
          <InputText v-model="search" placeholder="Название или штрихкод" @focus="showKeyboard($event.target)"
            @blur="hideKeyboard" />
        </IconField>
        <Button label="Добавить товары" icon="pi pi-plus" @click="openPicker" />
      </div>
    </div>

    <div class="filter-tabs">
      <button v-for="tab in tabs" :key="tab.value" class="filter-tab" :class="{ active: filter === tab.value }"
        :aria-pressed="filter === tab.value" @click="filter = tab.value">
        {{ tab.label }} <span class="tab-count">{{ tab.count }}</span>
      </button>
    </div>

    <div class="card table-card">
      <DataTable :value="shown" :loading="loading" data-key="id" scrollable scroll-height="flex" paginator
        :rows="50" :always-show-paginator="false">
        <template #empty>
          <div class="empty">
            <template v-if="products.length">Ничего не найдено</template>
            <template v-else-if="!loading">
              <p>В доставке пока нет товаров</p>
              <Button label="Добавить товары" icon="pi pi-plus" @click="openPicker" />
            </template>
          </div>
        </template>
        <Column header="Фото" style="width:100px">
          <template #body="{ data }">
            <button class="photo-btn" :title="data.image_url ? 'Изменить фото' : 'Добавить фото'"
              :aria-label="`Фото: ${data.name}`" @click="openPhoto(data)">
              <img v-if="data.image_url" :src="productImageSrc(data.image_url)" alt="" loading="lazy" />
              <i v-else class="pi pi-camera" />
            </button>
          </template>
        </Column>
        <Column header="Товар" field="name" sortable>
          <template #body="{ data }">
            <div class="name">{{ data.name }}</div>
            <div class="sub">{{ data.category_name || 'Без категории' }}</div>
          </template>
        </Column>
        <Column header="Цена" field="price" sortable style="width:190px">
          <template #body="{ data }">
            <span class="font-mono">{{ formatPrice(data.price) }}</span> <span class="sub">/ {{ data.unit }}</span>
          </template>
        </Column>
        <Column header="Остаток" field="stock_qty" sortable style="width:170px">
          <template #body="{ data }"><Tag v-bind="stockTag(data)" /></template>
        </Column>
        <Column style="width:150px">
          <template #body="{ data }">
            <Button label="Убрать" class="p-button-secondary" :disabled="busy.has(data.id)"
              :aria-label="`Убрать из доставки: ${data.name}`" @click="setDelivery(data, false)" />
          </template>
        </Column>
      </DataTable>
    </div>

    <Dialog v-model:visible="showPicker" modal header="Добавить в доставку" :style="{ width: '640px' }">
      <div class="picker">
        <InputText v-model="pickerSearch" placeholder="Название или штрихкод" autofocus
          @focus="showKeyboard($event.target)" @blur="hideKeyboard" @input="onPickerSearch" />
        <p class="sub">Клиенты заказывают только целые единицы — не добавляйте товар на развес.</p>
        <div class="picker-list" :class="{ stale: pickerLoading }">
          <div v-for="p in found" :key="p.id" class="picker-row">
            <div class="grow">
              <div class="name">{{ p.name }}</div>
              <div class="sub"><span class="font-mono">{{ formatPrice(p.price) }}</span> / {{ p.unit }}</div>
            </div>
            <span v-if="inDelivery.has(p.id)" class="added"><i class="pi pi-check" /> В доставке</span>
            <Button v-else label="Добавить" :disabled="busy.has(p.id)" :aria-label="`Добавить в доставку: ${p.name}`"
              @click="setDelivery(p, true)" />
          </div>
          <div v-if="!found.length" class="empty">{{ pickerLoading ? 'Загрузка…' : 'Ничего не найдено' }}</div>
        </div>
        <p v-if="foundTotal > found.length" class="sub">
          Показано {{ found.length }} из {{ foundTotal }}. Уточните поиск.
        </p>
      </div>
      <template #footer>
        <Button label="Готово" style="flex:1" @click="showPicker = false" />
      </template>
    </Dialog>

    <Dialog v-model:visible="showPhoto" modal :header="photoProduct?.name" :style="{ width: '520px' }"
      :closable="!uploading" :close-on-escape="!uploading">
      <ProductPhotoField v-if="photoProduct" :key="photoProduct.id" :model-value="photoProduct.image_url || ''"
        v-model:uploading="uploading" @update:model-value="savePhoto" />
      <template #footer>
        <Button label="Готово" :disabled="uploading" style="flex:1" @click="showPhoto = false" />
      </template>
    </Dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import Dialog from 'primevue/dialog'
import IconField from 'primevue/iconfield'
import InputIcon from 'primevue/inputicon'
import InputText from 'primevue/inputtext'
import Tag from 'primevue/tag'
import ProductPhotoField from '../components/ProductPhotoField.vue'
import { useApi } from '../composables/useApi.js'
import { useVirtualKeyboard } from '../composables/useVirtualKeyboard.js'
import { productImageSrc } from '../utils/productImage.js'

const api = useApi()
const toast = useToast()
const { show: showKeyboard, hide: hideKeyboard } = useVirtualKeyboard()

const showError = (e) => toast.add({ severity: 'error', summary: 'Ошибка', detail: e.message, life: 5000 })

// ── List ─────────────────────────────────────────────────────────

const products = ref([])
const loading = ref(false)
const search = ref('')
const filter = ref('all')
const inDelivery = computed(() => new Set(products.value.map((p) => p.id)))

// Customers order whole units, so half a kilo left can't be ordered.
const FILTERS = {
  all: () => true,
  no_photo: (p) => !p.image_url,
  out: (p) => p.stock_qty < 1
}
const tabs = computed(() =>
  [['all', 'Все'], ['no_photo', 'Без фото'], ['out', 'Нет в наличии']].map(([value, label]) => ({
    value, label, count: products.value.filter(FILTERS[value]).length
  })))
const shown = computed(() => {
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
  return products.value.filter((p) => {
    const text = `${p.name} ${p.barcodes || ''}`.toLowerCase()
    return FILTERS[filter.value](p) && words.every((w) => text.includes(w))
  })
})

async function load() {
  loading.value = true
  try {
    products.value = await api.get('/api/delivery/products')
  } catch (e) {
    showError(e)
  } finally {
    loading.value = false
  }
}

const busy = ref(new Set())
async function setDelivery(product, enabled) {
  busy.value.add(product.id)
  try {
    await api.put(`/api/products/${product.id}`, { delivery_enabled: enabled })
    toast.add({ severity: 'success', summary: enabled ? 'Добавлено в доставку' : 'Убрано из доставки', detail: product.name, life: 2000 })
    await load()
  } catch (e) {
    showError(e)
  } finally {
    busy.value.delete(product.id)
  }
}

// ── Adding ───────────────────────────────────────────────────────

const showPicker = ref(false)
const pickerSearch = ref('')
const pickerLoading = ref(false)
const found = ref([])
const foundTotal = ref(0)

function openPicker() {
  pickerSearch.value = ''
  found.value = []
  showPicker.value = true
  findProducts()
}

let findId = 0
async function findProducts() {
  const id = ++findId
  pickerLoading.value = true
  try {
    const params = new URLSearchParams({ page: 1, limit: 50 })
    if (pickerSearch.value.trim()) params.set('search', pickerSearch.value.trim())
    const res = await api.get(`/api/products?${params}`)
    if (id !== findId) return // a newer search is on its way
    found.value = res.data
    foundTotal.value = res.total
  } catch (e) {
    if (id === findId) showError(e)
  } finally {
    if (id === findId) pickerLoading.value = false
  }
}

let searchTimer
function onPickerSearch() {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(findProducts, 300)
}
onUnmounted(() => clearTimeout(searchTimer))

// ── Photo ────────────────────────────────────────────────────────

const showPhoto = ref(false)
const photoProduct = ref(null)
const uploading = ref(false)

function openPhoto(product) {
  photoProduct.value = product
  showPhoto.value = true
}

async function savePhoto(url) {
  const product = photoProduct.value
  try {
    await api.put(`/api/products/${product.id}`, { image_url: url })
    product.image_url = url
    toast.add({ severity: 'success', summary: url ? 'Фото сохранено' : 'Фото удалено', detail: product.name, life: 2000 })
  } catch (e) {
    showError(e)
  }
}

function stockTag({ stock_qty: qty, low_stock_threshold: threshold }) {
  if (qty < 0) return { value: `Дефицит (${qty})`, severity: 'danger' }
  if (qty < 1) return { value: 'Нет в наличии', severity: 'danger' }
  if (qty <= (threshold ?? 5)) return { value: `Мало (${qty})`, severity: 'warn' }
  return { value: `${qty} на складе`, severity: 'success' }
}

function formatPrice(n) {
  const [int, dec] = parseFloat(n || 0).toFixed(2).split('.')
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0') + '.' + dec
}

onMounted(load)
</script>

<style scoped>
.delivery-products { padding: 20px; display: flex; flex-direction: column; height: 100%; gap: 15px; }
.view-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
.header-actions { display: flex; align-items: center; gap: 10px; }
.view-title { font-size: 24px; font-weight: 800; color: var(--text-primary); }
.view-subtitle { font-size: 13px; color: var(--text-secondary); margin-top: 2px; }

.filter-tabs { display: flex; gap: 8px; flex-wrap: wrap; }
.filter-tab {
  display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 8px 18px; border-radius: 22px;
  background: var(--bg-input); border: 1px solid var(--border-default); color: var(--text-secondary);
  font: 600 13px var(--font-sans); cursor: pointer;
}
.filter-tab.active { background: var(--accent-glow); color: var(--text-accent); border-color: var(--accent-1); }
.tab-count { background: var(--bg-surface); border-radius: 10px; padding: 2px 7px; font-size: 11px; }

.table-card { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
.empty { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 48px; text-align: center; color: var(--text-secondary); }
.name { font-weight: 600; color: var(--text-primary); overflow-wrap: anywhere; }
.sub { font-size: 12px; color: var(--text-secondary); }

.photo-btn {
  display: grid; place-items: center; width: 64px; height: 64px; padding: 0; overflow: hidden; border-radius: 12px;
  background: var(--bg-input); border: 1px dashed var(--border-default); color: var(--text-secondary); font-size: 20px; cursor: pointer;
}
.photo-btn:has(img) { border-style: solid; }
.photo-btn:hover { border-color: var(--accent-1); color: var(--text-accent); }
.photo-btn img { width: 100%; height: 100%; object-fit: cover; }

.picker { display: flex; flex-direction: column; gap: 10px; }
.picker-list { height: 46vh; overflow-y: auto; }
.picker-list.stale { opacity: .6; }
.picker-row { display: flex; align-items: center; gap: 12px; min-height: 72px; padding: 8px 4px; border-bottom: 1px solid var(--border-subtle); }
.grow { flex: 1; min-width: 0; }
.added { display: flex; align-items: center; gap: 6px; padding: 0 12px; color: var(--success); font-weight: 600; font-size: 14px; }
</style>
