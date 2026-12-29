<template>
  <form class="step" @submit.prevent="save">
    <span class="medallion"><AppIcon name="pin" /></span>
    <h1>{{ t.addressTitle }}</h1>
    <button type="button" class="btn secondary" :class="{ saved: location }" :disabled="busy" @click="locate">
      <AppIcon :name="location ? 'check' : 'pin'" /> {{ location ? t.locationSaved : t.shareLocation }}
    </button>
    <p v-if="failed" class="notice error" role="alert">{{ t.locationFailed }}</p>
    <label>
      <span class="hint">{{ t.addressLabel }}</span>
      <textarea v-model="text" rows="3" maxlength="500" :placeholder="t.addressPlaceholder" />
    </label>
    <button class="btn" :disabled="text.trim().length < 3">{{ t.continue }}</button>
  </form>
</template>

<script setup>
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { t } from '../i18n.js'
import { address } from '../store.js'
import { requestLocation } from '../telegram.js'

const emit = defineEmits(['done'])
const text = ref(address.text)
const location = ref(address.lat === null ? null : { lat: address.lat, lng: address.lng })
const busy = ref(false)
const failed = ref(false)

async function locate() {
  busy.value = true
  const found = await requestLocation()
  failed.value = !found
  if (found) location.value = found
  busy.value = false
}

function save() {
  Object.assign(address, { text: text.value.trim(), lat: null, lng: null, ...location.value })
  emit('done')
}
</script>
