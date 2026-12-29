export const tg = window.Telegram?.WebApp

export const haptic = (type = 'light') => {
  if (tg?.isVersionAtLeast('6.1')) tg.HapticFeedback.impactOccurred(type)
}

/** Resolves true when the user agreed to share their number with the bot. */
export function requestContact() {
  return new Promise((resolve) => {
    if (!tg?.isVersionAtLeast('6.9')) return resolve(false)
    tg.requestContact((shared) => resolve(!!shared))
  })
}

function browserLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 15000 }
    )
  })
}

/** Resolves { lat, lng }, or null when location is denied or unavailable. */
export async function requestLocation() {
  const manager = tg?.isVersionAtLeast('8.0') ? tg.LocationManager : null
  if (!manager) return browserLocation()
  if (!manager.isInited) await new Promise((resolve) => manager.init(resolve))
  if (!manager.isLocationAvailable) return browserLocation()
  // After a refusal Telegram won't ask again; only its settings can allow it.
  if (manager.isAccessRequested && !manager.isAccessGranted) {
    manager.openSettings()
    return null
  }
  return new Promise((resolve) =>
    manager.getLocation((l) => resolve(l ? { lat: l.latitude, lng: l.longitude } : null))
  )
}

export function confirmDialog(message) {
  return new Promise((resolve) => {
    if (tg?.isVersionAtLeast('6.2')) tg.showConfirm(message, resolve)
    else resolve(window.confirm(message))
  })
}

/** Follows Telegram's light/dark mode and paints its frame in our colours. */
export function followTheme() {
  const apply = () => {
    const root = document.documentElement
    root.dataset.theme = tg?.colorScheme === 'dark' ? 'dark' : 'light'
    const color = (name) => getComputedStyle(root).getPropertyValue(name).trim()
    if (tg?.isVersionAtLeast('6.1')) tg.setBackgroundColor(color('--bg'))
    if (tg?.isVersionAtLeast('6.9')) tg.setHeaderColor(color('--hero'))
    if (tg?.isVersionAtLeast('7.10')) tg.setBottomBarColor(color('--bg'))
  }
  apply()
  tg?.onEvent('themeChanged', apply)
}
