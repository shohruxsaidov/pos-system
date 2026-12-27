import { tg } from './telegram.js'

export class ApiError extends Error {
  constructor(code, details) {
    super(code)
    this.code = code
    this.details = details
  }
}

/** Throws ApiError; `code` is a key of the i18n `errors` table. */
export async function api(method, path, body) {
  let res, data
  try {
    res = await fetch(`/api/delivery/app${path}`, {
      method,
      headers: {
        Authorization: `tma ${tg?.initData || ''}`,
        ...(body && { 'Content-Type': 'application/json' })
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    })
    data = await res.json()
  } catch {
    throw new ApiError('network')
  }
  if (!res.ok) throw new ApiError(data.code || 'server_error', data.details)
  return data
}
