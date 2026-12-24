/** Port of friendlyApiError (core/auth/auth_error_messages.dart), non-assistant branch. */
import { ApiError } from '@/api/client'

const cap = (s: string) => (s.length <= 420 ? s : `${s.slice(0, 420)}…`)

export function friendlyApiError(e: unknown): string {
  if (!(e instanceof ApiError)) return 'Something went wrong. Please try again.'
  const sc = e.status
  if (sc === 0) return 'No connection. Nothing was saved. Try again when you are online.'
  if (sc === 402) return 'Monthly AI usage limit reached. Ask your owner or try again next month.'
  if (sc === 403) return "You don't have permission for this action."
  if (sc === 401) return 'Session expired. Please sign in again.'
  if (sc === 404) return 'This item was not found.'
  if (sc === 408) return 'Request timed out. Please try again.'
  if (sc === 429) return 'Too many requests. Wait a moment and try again.'
  if (sc === 409 || sc === 410) {
    const d = e.detail
    if (typeof d === 'string' && d.trim() === 'integrity_error')
      return 'Stock save was blocked by server audit settings. Ask the owner to run the latest database update, then try again.'
    if (d && typeof d === 'object' && !Array.isArray(d)) {
      const { code, message } = d as { code?: unknown; message?: unknown }
      const msg = String(message ?? '').trim()
      if (msg) {
        if (code === 'DUPLICATE_PURCHASE_DETECTED') return 'Duplicate purchase: similar entry exists for this date.'
        if (code === 'STALE_STOCK_VERSION' || code === 'STOCK_VERSION_CONFLICT') return 'Stock changed while you were editing. Refresh and try again.'
        return cap(msg)
      }
    }
    return 'Someone else updated this item. Please refresh and try again.'
  }
  if (sc === 400 || sc === 422) {
    const msg = e.detail === undefined || e.detail === null ? '' : ApiError.messageOf(sc, e.detail)
    return msg && !msg.startsWith('Request failed') ? cap(msg) : 'Please check your input and try again.'
  }
  if (sc === 503) return 'Server is starting up. Retrying automatically…'
  if (sc >= 500) return 'Something went wrong on our side. Please try again.'
  return 'Something went wrong. Please try again.'
}

/** fastApiDetailString */
export function apiDetailString(e: unknown): string | null {
  if (!(e instanceof ApiError) || e.detail === undefined || e.detail === null) return null
  return ApiError.messageOf(e.status, e.detail)
}
