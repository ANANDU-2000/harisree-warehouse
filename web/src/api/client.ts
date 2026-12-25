/** Single API client. Screens never call fetch directly (enforced by ESLint). */
import { tokenStore } from '@/auth/tokens'

export class ApiError extends Error {
  readonly status: number
  readonly detail: unknown
  readonly code: string | undefined
  constructor(status: number, detail: unknown) {
    super(ApiError.messageOf(status, detail))
    this.status = status
    this.detail = detail
    this.code =
      detail && typeof detail === 'object' && 'code' in detail ? String((detail as { code: unknown }).code) : undefined
  }
  /** FastAPI errors: {detail: string} | {detail: [{msg}]} | {detail: {message}}. */
  static messageOf(status: number, detail: unknown): string {
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail) && detail[0] && typeof detail[0] === 'object' && 'msg' in detail[0]) {
      return String((detail[0] as { msg: unknown }).msg).replace(/^Value error, /, '')
    }
    if (detail && typeof detail === 'object' && 'message' in detail) return String((detail as { message: unknown }).message)
    if (status === 0) return 'No connection. Check the network and try again.'
    if (status >= 500) return 'Server error. Please try again.'
    return `Request failed (${status})`
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
export interface ApiOptions {
  method?: Method
  body?: unknown
  query?: Record<string, string | number | boolean | null | undefined>
  headers?: Record<string, string>
  signal?: AbortSignal
  /** Skip auth header + refresh (login/refresh/public endpoints). */
  anonymous?: boolean
  timeoutMs?: number
}

/** Backend CSRF guard (main.py app_requested_with_guard) rejects browser writes without this header. */
export const APP_HEADERS = { 'X-Requested-With': 'harisree-app' } as const

type RefreshResult = 'ok' | 'rejected' | 'network'
let refreshInFlight: Promise<RefreshResult> | null = null
let onAuthLost: (() => void) | null = null
export function setAuthLostHandler(fn: () => void) {
  onAuthLost = fn
}

/** Single-flight refresh: concurrent 401s share one /auth/refresh call. */
async function refreshTokens(): Promise<RefreshResult> {
  if (refreshInFlight) return refreshInFlight
  const refresh = tokenStore.refresh()
  if (!refresh) return 'rejected'
  refreshInFlight = (async () => {
    try {
      const res = await fetch('/v1/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...APP_HEADERS },
        body: JSON.stringify({ refresh_token: refresh }),
      })
      // Only a clear "this sign-in is not valid" ends the session; a busy or restarting server must not.
      if (!res.ok) return [400, 401, 403, 422].includes(res.status) ? 'rejected' : 'network'
      const data = (await res.json()) as { access_token: string; refresh_token: string }
      tokenStore.set(data.access_token, data.refresh_token)
      return 'ok'
    } catch {
      // Network failure is not an auth failure: keep the tokens so Retry can resume.
      return 'network'
    } finally {
      refreshInFlight = null
    }
  })()
  return refreshInFlight
}

function buildUrl(path: string, query?: ApiOptions['query']): string {
  if (!query) return path
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (Array.isArray(v)) v.forEach((x) => qs.append(k, String(x))) // repeated params, as FastAPI list queries expect
    else if (v !== undefined && v !== null && v !== '') qs.set(k, String(v))
  }
  const s = qs.toString()
  return s ? `${path}?${s}` : path
}

/** Set once by the query client: called after any successful business write so every screen refetches (no stale totals). */
let writeListener: ((path: string) => void) | undefined
export const onBusinessWrite = (fn: (path: string) => void) => { writeListener = fn }
/** Told how every write ended: for "why did it not save?". `error` = undefined when it was saved. */
let resultListener: ((method: string, path: string, error?: unknown) => void) | undefined
export const onWriteResult = (fn: NonNullable<typeof resultListener>) => { resultListener = fn }
const SKIP_WRITE_SYNC = /\/(draft|assistant|ai|push|realtime|auth|telemetry|logs?)(\/|$)/

export async function api<T>(path: string, opts: ApiOptions = {}): Promise<T> {
  if (!opts.method || opts.method === 'GET' || !path.includes('/businesses/')) return call<T>(path, opts)
  try {
    const r = await call<T>(path, opts)
    resultListener?.(opts.method, path)
    return r
  } catch (e) { resultListener?.(opts.method, path, e); throw e }
}
async function call<T>(path: string, opts: ApiOptions, retried = false): Promise<T> {
  // Just opened: sign in first, instead of asking, being refused and asking again over a slow line.
  if (!opts.anonymous && !retried && !tokenStore.access() && tokenStore.refresh() && (await refreshTokens()) === 'network') throw new ApiError(0, null)
  const headers: Record<string, string> = { Accept: 'application/json', ...APP_HEADERS, ...opts.headers }
  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData
  if (opts.body !== undefined && !isForm) headers['Content-Type'] = 'application/json'
  const access = tokenStore.access()
  if (!opts.anonymous && access) headers.Authorization = `Bearer ${access}`

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 30_000)
  opts.signal?.addEventListener('abort', () => ctrl.abort())

  let res: Response
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body === undefined ? undefined : isForm ? (opts.body as FormData) : JSON.stringify(opts.body),
      signal: ctrl.signal,
    })
  } catch (e) {
    if (opts.signal?.aborted) throw e
    throw new ApiError(0, null)
  } finally {
    clearTimeout(timer)
  }

  if (res.status === 401 && !opts.anonymous && !retried) {
    const r = await refreshTokens()
    if (r === 'ok') return call<T>(path, opts, true)
    if (r === 'network') throw new ApiError(0, null)
    tokenStore.clear()
    onAuthLost?.()
  }
  if (res.ok && opts.method && opts.method !== 'GET' && path.includes('/businesses/') && !SKIP_WRITE_SYNC.test(path)) writeListener?.(path)
  if (res.status === 204) return undefined as T
  const text = await res.text()
  const data: unknown = text ? safeJson(text) : null
  if (!res.ok) {
    const detail = data && typeof data === 'object' && 'detail' in data ? (data as { detail: unknown }).detail : data
    throw new ApiError(res.status, detail)
  }
  return data as T
}

function safeJson(t: string): unknown {
  try {
    return JSON.parse(t)
  } catch {
    return t
  }
}

/** Business-scoped path helper: biz('/stock/list') -> /v1/businesses/{id}/stock/list */
export function bizPath(businessId: string, path: string): string {
  return `/v1/businesses/${businessId}${path.startsWith('/') ? path : `/${path}`}`
}

/** Binary download (exports). Same auth + one refresh retry as api(). */
export async function apiBlob(path: string, query?: ApiOptions['query'], retried = false, post?: unknown): Promise<Blob> {
  const access = tokenStore.access()
  const res = await fetch(buildUrl(path, query), { method: post === undefined ? 'GET' : 'POST', headers: { ...APP_HEADERS, ...(post === undefined ? {} : { 'Content-Type': 'application/json' }), ...(access ? { Authorization: `Bearer ${access}` } : {}) }, body: post === undefined ? undefined : JSON.stringify(post) })
  if (res.status === 401 && !retried && (await refreshTokens()) === 'ok') return apiBlob(path, query, true, post)
  if (!res.ok) throw new ApiError(res.status, null)
  return res.blob()
}

/** NDJSON stream (assistant chat and voice; body may be FormData). Same auth + one refresh retry as api(); yields one parsed object per line. */
export async function* apiStream<T>(path: string, body: unknown, signal?: AbortSignal, retried = false): AsyncGenerator<T> {
  const access = tokenStore.access()
  let res: Response
  try {
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData
    res = await fetch(path, {
      method: 'POST',
      headers: { ...(isForm ? {} : { 'Content-Type': 'application/json' }), ...APP_HEADERS, ...(access ? { Authorization: `Bearer ${access}` } : {}) },
      body: isForm ? (body as FormData) : JSON.stringify(body),
      signal,
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new ApiError(0, null)
  }
  if (res.status === 401 && !retried && (await refreshTokens()) === 'ok') {
    yield* apiStream<T>(path, body, signal, true)
    return
  }
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '')
    const data = text ? safeJson(text) : null
    throw new ApiError(res.status, data && typeof data === 'object' && 'detail' in data ? (data as { detail: unknown }).detail : data)
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (line) yield safeJson(line) as T
    }
  }
  if (buf.trim()) yield safeJson(buf.trim()) as T
}
