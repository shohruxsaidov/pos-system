import { createHash, timingSafeEqual } from 'crypto'

const digest = (s) => createHash('sha256').update(s).digest()

/** onRequest hook: only the shop's own POS backend knows API_KEY. */
export async function requireApiKey(req, reply) {
  const key = req.headers['x-api-key']
  const expected = process.env.API_KEY
  if (!key || !expected || !timingSafeEqual(digest(key), digest(expected)))
    return reply.code(401).send({ error: 'Unauthorized', code: 'unauthorized' })
}
