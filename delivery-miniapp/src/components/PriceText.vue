<template>
  <span class="price">{{ parts[0] }}<small>.{{ parts[1] }}</small></span>
</template>

<script setup>
import { computed } from 'vue'
import { formatPrice } from '../i18n.js'

const props = defineProps({ value: { type: [Number, String], default: 0 } })
const parts = computed(() => formatPrice(props.value).split('.'))
</script>
