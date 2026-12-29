import { createHash } from 'crypto'
import { CreateBucketCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

// Product photos, kept in RustFS (S3-compatible). Only this server talks to
// the storage; customers and the shop get photos through /delivery/images/.

const { S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY, S3_BUCKET = 'product-images' } = process.env

const s3 =
  S3_ENDPOINT &&
  new S3Client({
    endpoint: S3_ENDPOINT,
    region: 'us-east-1',
    credentials: { accessKeyId: S3_ACCESS_KEY || '', secretAccessKey: S3_SECRET_KEY || '' },
    forcePathStyle: true
  })

export const imagesConfigured = !!s3
export const IMAGE_NAME = /^[0-9a-f]{64}\.(jpg|png|webp)$/
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

/** Judged by content: the declared type and file name can be anything. */
export function imageExtension(buf) {
  if (buf.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg'
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  return null
}

/** Named by content, so a name never changes meaning and can be cached forever. */
export async function saveImage(buf, ext) {
  const name = `${createHash('sha256').update(buf).digest('hex')}.${ext}`
  const put = () =>
    s3.send(
      new PutObjectCommand({ Bucket: S3_BUCKET, Key: name, Body: buf, ContentType: TYPES[ext] }),
      { abortSignal: AbortSignal.timeout(20000) }
    )
  try {
    await put()
  } catch (e) {
    if (e.name !== 'NoSuchBucket') throw e // a new storage starts empty
    await s3.send(new CreateBucketCommand({ Bucket: S3_BUCKET }))
    await put()
  }
  return name
}

/** Resolves { type, length, body }, or null when there is no such photo. */
export async function readImage(name) {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: name }))
    return { type: TYPES[name.split('.')[1]], length: res.ContentLength, body: res.Body }
  } catch (e) {
    if (e.name === 'NoSuchKey' || e.name === 'NoSuchBucket') return null
    throw e
  }
}
