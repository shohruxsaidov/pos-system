import { createApp } from 'vue'
import '@fontsource-variable/onest'
import '@fontsource-variable/unbounded'
import App from './App.vue'
import './style.css'
import { followTheme } from './telegram.js'

followTheme()
createApp(App).mount('#app')
