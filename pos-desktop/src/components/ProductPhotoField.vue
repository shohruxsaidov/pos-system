<template>
  <div class="photo-field" :class="{ over: dragging }" @dragover.prevent="dragging = true"
    @dragleave="dragging = false" @drop.prevent="onDrop">
    <div class="photo-preview">
      <i v-if="uploading" class="pi pi-spin pi-spinner" />
      <img v-else-if="modelValue" :src="productImageSrc(modelValue)" alt="Фото товара" />
      <i v-else class="pi pi-image" />
    </div>
    <div class="photo-side">
      <div class="photo-actions">
        <Button :label="modelValue ? 'Заменить' : 'Выбрать фото'" icon="pi pi-upload" :disabled="uploading"
          @click="input.click()" />
        <Button v-if="modelValue" icon="pi pi-trash" class="p-button-secondary" aria-label="Удалить фото"
          :disabled="uploading" @click="$emit('update:modelValue', '')" />
      </div>
      <span v-if="error" class="photo-error" role="alert">{{ error }}</span>
      <span v-else class="photo-hint">Видно клиентам в доставке. Можно перетащить файл сюда.</span>
    </div>
    <input ref="input" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="onPick" />
  </div>
</template>

<script setup>
import { ref } from 'vue'
import Button from 'primevue/button'
import { useApi } from '../composables/useApi.js'
import { productImageSrc, shrinkPhoto } from '../utils/productImage.js'

defineProps({ modelValue: { type: String, default: '' } })
const emit = defineEmits(['update:modelValue'])
const uploading = defineModel('uploading', { type: Boolean, default: false })

const api = useApi()
const input = ref(null)
const dragging = ref(false)
const error = ref('')

async function upload(file) {
  if (!file || uploading.value) return
  uploading.value = true
  error.value = ''
  try {
    const body = new FormData()
    body.append('file', await shrinkPhoto(file), 'photo.jpg')
    emit('update:modelValue', (await api.post('/api/products/image', body)).image_url)
  } catch (e) {
    error.value = e.message
  } finally {
    uploading.value = false
  }
}

function onPick(event) {
  const [file] = event.target.files
  event.target.value = '' // choosing the same file again must fire a change
  upload(file)
}

function onDrop(event) {
  dragging.value = false
  upload(event.dataTransfer.files[0])
}
</script>

<style scoped>
.photo-field { display: flex; align-items: center; gap: 14px; padding: 12px; border: 1px dashed var(--border-default); border-radius: 12px; }
.photo-field.over { border-color: var(--accent-1); background: var(--bg-hover); }
.photo-preview { flex: none; display: grid; place-items: center; width: 96px; height: 96px; border-radius: 10px; overflow: hidden; background: var(--bg-input); color: var(--text-muted); font-size: 28px; }
.photo-preview img { width: 100%; height: 100%; object-fit: cover; }
.photo-side { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.photo-actions { display: flex; gap: 8px; }
.photo-hint { font-size: 12px; color: var(--text-secondary); }
.photo-error { font-size: 13px; color: var(--danger); }
</style>
