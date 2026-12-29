import { getApiBaseUrl } from '../config/apiConfig.js'

/** Uploaded photos are stored as a path on the backend; older ones may be full URLs. */
export const productImageSrc = (url) => (url?.startsWith('/') ? getApiBaseUrl() + url : url || '')

const MAX_SIDE = 1000

/** Shrinks a photo for the catalog: phone cameras produce files of many megabytes. */
export async function shrinkPhoto(file) {
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('Не удалось открыть фото. Выберите JPG, PNG или WebP')
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff' // JPEG has no transparency
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  if (!blob) throw new Error('Не удалось обработать фото')
  return blob
}
