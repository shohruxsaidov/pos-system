<template>
  <section class="step">
    <span class="medallion"><AppIcon name="phone" /></span>
    <h1>{{ t.phoneTitle }}</h1>
    <p class="hint">{{ t.phoneText }}</p>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <button class="btn" :disabled="busy" @click="share">{{ busy ? t.phoneWaiting : t.sharePhone }}</button>
  </section>
</template>

<script setup>
import { ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { errorText, t } from '../i18n.js'
import { customer, loadProfile } from '../store.js'
import { requestContact } from '../telegram.js'

const busy = ref(false)
const error = ref('')

async function share() {
  busy.value = true
  error.value = ''
  try {
    if (!(await requestContact())) throw { code: 'phone_declined' }
    // Telegram delivers the number to the bot, so wait for the server to get it.
    for (let i = 0; i < 12 && !customer.value.phone; i++) {
      await new Promise((r) => setTimeout(r, 1000))
      await loadProfile()
    }
    if (!customer.value.phone) throw { code: 'phone_timeout' }
  } catch (e) {
    error.value = errorText(e)
  } finally {
    busy.value = false
  }
}
</script>
