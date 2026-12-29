import { IMAGE_NAME, imageExtension, imagesConfigured, readImage, saveImage } from '../services/imageStore.js'
import { requireApiKey } from '../utils/apiKey.js'

const MAX_BYTES = 5 * 1024 * 1024

export default async function imageRoutes(fastify) {
  // Encapsulated: applies only to the routes of this plugin.
  fastify.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (req, body, done) =>
    done(null, body)
  )

  // The shop's POS backend uploads the raw file.
  fastify.post(
    '/api/delivery/pos/images',
    { onRequest: [requireApiKey], bodyLimit: MAX_BYTES },
    async (req, reply) => {
      const fail = (status, code, error) => reply.code(status).send({ error, code })
      if (!imagesConfigured)
        return fail(503, 'images_not_configured', 'Хранилище фото не настроено в облаке')
      const ext = Buffer.isBuffer(req.body) && imageExtension(req.body)
      if (!ext) return fail(400, 'invalid_image', 'Нужно фото в формате JPG, PNG или WebP')
      try {
        return reply.code(201).send({ url: `/delivery/images/${await saveImage(req.body, ext)}` })
      } catch (err) {
        req.log.error(err)
        return fail(502, 'image_storage_error', 'Хранилище фото недоступно. Попробуйте позже')
      }
    }
  )

  // Public: the mini app shows these in plain <img> tags.
  fastify.get('/delivery/images/:name', async (req, reply) => {
    const { name } = req.params
    const image = imagesConfigured && IMAGE_NAME.test(name) ? await readImage(name) : null
    if (!image) return reply.code(404).send({ error: 'Not found', code: 'not_found' })
    return reply
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Length', image.length)
      .type(image.type)
      .send(image.body)
  })
}
