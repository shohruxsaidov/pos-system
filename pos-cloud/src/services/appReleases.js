import { readdir, stat } from 'fs/promises'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'

// APKs are committed to git by each app's build.sh. The Docker image keeps the
// same relative paths, with only the newest file of each app.
const root = process.env.APP_RELEASES_ROOT || join(dirname(fileURLToPath(import.meta.url)), '../../..')

const APPS = [
  { id: 'admin-pos', dir: join(root, 'pos-mobile-flutter/releases') },
  { id: 'courier', dir: join(root, 'pos-courier-flutter/releases') }
]

const compareVersions = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number))
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] || 0) - (y[i] || 0)
    if (diff) return diff
  }
  return 0
}

/** The newest `<id>-v<version>.apk` of an app, or null if there is none. */
export async function latestRelease(id) {
  const app = APPS.find((a) => a.id === id)
  if (!app) return null
  const files = await readdir(app.dir).catch((err) => {
    if (err.code === 'ENOENT') return []
    throw err
  })
  const [newest] = files
    .filter((file) => file.startsWith(`${id}-v`))
    .map((file) => ({ file, version: file.slice(id.length + 2).match(/^(\d+(?:\.\d+)*)\.apk$/)?.[1] }))
    .filter((r) => r.version)
    .sort((a, b) => compareVersions(b.version, a.version))
  if (!newest) return null
  const { size } = await stat(join(app.dir, newest.file))
  return { id, ...newest, dir: app.dir, size }
}

export async function listReleases() {
  return (await Promise.all(APPS.map((app) => latestRelease(app.id)))).filter(Boolean)
}
