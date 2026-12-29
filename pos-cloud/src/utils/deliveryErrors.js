import { DeliveryError } from '../services/deliveryService.js'

/** Error handler shared by the delivery route plugins. */
export function deliveryErrorHandler(err, req, reply) {
  if (err instanceof DeliveryError)
    return reply
      .code(err.statusCode)
      .send({ error: err.message, code: err.code, details: err.details })
  if (err.statusCode && err.statusCode < 500)
    return reply.code(err.statusCode).send({ error: err.message, code: 'invalid_request' })
  req.log.error(err)
  return reply.code(500).send({ error: 'Ошибка сервера', code: 'server_error' })
}
