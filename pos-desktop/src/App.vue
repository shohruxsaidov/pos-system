<template>
  <div class="app-shell">
    <!-- Sidebar Nav (when logged in, hidden on POS) -->
    <Transition name="sidebar-slide">
      <aside v-if="session.isLoggedIn && route.path !== '/pos'" class="sidebar">
        <div class="sidebar-brand">
          <div class="brand-icon">
            <i class="pi pi-shopping-bag" />
          </div>
          <span class="brand-name">POS</span>
        </div>

        <nav class="sidebar-nav">
          <RouterLink v-for="item in navItems" :key="item.to" :to="item.to" class="nav-item"
            active-class="nav-item--active">
            <i :class="item.icon" class="nav-icon" />
            <span class="nav-label">{{ item.label }}</span>
          </RouterLink>
        </nav>

        <div class="sidebar-footer">
          <div class="user-card">
            <div class="user-avatar">{{ session.user?.name?.[0] }}</div>
            <div class="user-info">
              <div class="user-name">{{ session.user?.name }}</div>
              <div class="user-role">{{ session.user?.role }}</div>
            </div>
          </div>
          <Button icon="pi pi-sign-out" class="p-button-secondary logout-btn" @click="logout"
            v-tooltip.right="'Выйти'" />
        </div>
      </aside>
    </Transition>

    <!-- Main Content -->
    <main class="main-content">
      <RouterView v-slot="{ Component, route }">
        <Transition :name="transitionName" mode="out-in">
          <component :is="Component" :key="route.path" />
        </Transition>
      </RouterView>
    </main>

    <!-- Status Bar (always visible when logged in) -->
    <StatusBar v-if="session.isLoggedIn" />

    <!-- Virtual Keyboard -->
    <VirtualKeyboard />

    <!-- Toast -->
    <Toast position="top-right" />
    <ConfirmDialog />
  </div>
</template>

<script setup>
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import { RouterLink, RouterView, useRouter, useRoute } from 'vue-router'
import { useSessionStore } from './stores/session.js'
import { useStatusStore } from './stores/status.js'
import { useToast } from 'primevue/usetoast'
import { useVirtualKeyboard } from './composables/useVirtualKeyboard.js'
import StatusBar from './components/StatusBar.vue'
import VirtualKeyboard from './components/VirtualKeyboard.vue'
import Button from 'primevue/button'
import Toast from 'primevue/toast'
import ConfirmDialog from 'primevue/confirmdialog'

const session = useSessionStore()
const status = useStatusStore()
const toast = useToast()
const router = useRouter()
const route = useRoute()
const { hide: hideKeyboard } = useVirtualKeyboard()

watch(() => route.path, hideKeyboard)

const transitionName = ref('page')
router.beforeEach((to, from) => {
  // if (to.path === '/pos' || from.path === '/pos') {
  //   transitionName.value = 'fade'
  // } else {
  transitionName.value = 'page'
  // }
})

const canDeliver = computed(() => ['manager', 'admin', 'warehouse'].includes(session.user?.role))

// Announce new delivery orders on every screen
watch(() => status.deliveryEvent, (event) => {
  if (event?.is_new && session.isLoggedIn && canDeliver.value) {
    toast.add({ severity: 'info', summary: 'Новый заказ на доставку', life: 10000 })
  }
})

const navItems = computed(() => {
  const items = [
    { to: '/home', icon: 'pi pi-home', label: 'Главная' },
    { to: '/pos', icon: 'pi pi-shopping-cart', label: 'POS' },
    { to: '/transactions', icon: 'pi pi-list', label: 'Транзакции' },
  ]
  if (canDeliver.value) items.push({ to: '/delivery', icon: 'pi pi-send', label: 'Доставка' })
  if (['manager', 'admin'].includes(session.user?.role)) {
    items.push({ to: '/delivery/products', icon: 'pi pi-shopping-bag', label: 'Товары доставки' })
    items.push({ to: '/categories', icon: 'pi pi-folder', label: 'Категории' })
    items.push({ to: '/inventory', icon: 'pi pi-box', label: 'Склад' })
    items.push({ to: '/reports', icon: 'pi pi-chart-bar', label: 'Отчёты' })
    items.push({ to: '/assistant', icon: 'pi pi-sparkles', label: 'Ассистент' })
    items.push({ to: '/incoming', icon: 'pi pi-truck', label: 'Приём' })
    items.push({ to: '/warehouse', icon: 'pi pi-warehouse', label: 'Склады' })
    items.push({ to: '/printer-settings', icon: 'pi pi-print', label: 'Принтеры' })
    items.push({ to: '/settings', icon: 'pi pi-cog', label: 'Настройки' })
  }
  return items
})

function logout() {
  session.logout()
  router.push('/login')
}

// Auto-logout after 15 minutes of inactivity
const INACTIVITY_TIMEOUT = 15 * 60 * 1000
let inactivityTimer = null

function resetInactivityTimer() {
  if (!session.isLoggedIn) return
  clearTimeout(inactivityTimer)
  inactivityTimer = setTimeout(() => {
    if (session.isLoggedIn) logout()
  }, INACTIVITY_TIMEOUT)
}

const activityEvents = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll']

onMounted(() => {
  activityEvents.forEach(e => window.addEventListener(e, resetInactivityTimer, { passive: true }))
  resetInactivityTimer()
})

onUnmounted(() => {
  activityEvents.forEach(e => window.removeEventListener(e, resetInactivityTimer))
  clearTimeout(inactivityTimer)
})
</script>

<style scoped>
.app-shell {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.app-shell>.main-content {
  overflow: auto;
}

/* When sidebar is present, layout changes */
.app-shell:has(.sidebar) {
  flex-direction: row;
  flex-wrap: wrap;
}

.app-shell:has(.sidebar)>.main-content {
  flex: 1;
}

.app-shell:has(.sidebar)> :last-child {
  width: 100%;
  flex-shrink: 0;
}

.sidebar {
  width: 220px;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  min-height: calc(100vh - 40px);
  /* Account for status bar height */
}

.sidebar-brand {
  height: 64px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  border-bottom: 1px solid var(--border-subtle);
}

.brand-icon {
  width: 36px;
  height: 36px;
  background: var(--gradient-hero);
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 16px;
  box-shadow: var(--shadow-accent);
}

.brand-name {
  font-size: 18px;
  font-weight: 800;
  background: var(--gradient-hero);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
}

.sidebar-nav {
  flex: 1;
  padding: 12px 8px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 12px;
  border-radius: 12px;
  color: var(--text-secondary);
  text-decoration: none;
  font-size: 14px;
  font-weight: 500;
  transition: all 0.15s;
}

.nav-item:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.nav-item--active {
  background: var(--accent-glow);
  color: var(--text-accent);
  font-weight: 600;
}

.nav-item--active .nav-icon {
  color: var(--accent-1);
}

.nav-icon {
  font-size: 18px;
  width: 24px;
}

.sidebar-footer {
  padding: 12px;
  border-top: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  gap: 8px;
}

.user-card {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  overflow: hidden;
}

.user-avatar {
  width: 36px;
  height: 36px;
  background: var(--gradient-accent);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 700;
  font-size: 14px;
  color: #fff;
  flex-shrink: 0;
}

.user-info {
  overflow: hidden;
}

.user-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.user-role {
  font-size: 11px;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.logout-btn {
  height: 36px !important;
  width: 36px !important;
  border-radius: 8px !important;
  padding: 0 !important;
  flex-shrink: 0;
}

.main-content {
  flex: 1;
  overflow: auto;
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - 40px);
  /* Account for status bar height */
}

/* Sidebar slide transition */
.sidebar-slide-enter-active,
.sidebar-slide-leave-active {
  transition: width 0.22s ease, opacity 0.22s ease;
  overflow: hidden;
}

.sidebar-slide-enter-from,
.sidebar-slide-leave-to {
  width: 0;
  opacity: 0;
}

/* Fade transition (to/from POS) */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* Page transition */
.page-enter-active,
.page-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.page-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.page-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
