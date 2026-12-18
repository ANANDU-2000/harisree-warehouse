import { api, ApiError, bizPath } from '@/api/client'

export type Obj = Record<string, unknown>
export const lookupBarcode = (bid: string, code: string, signal?: AbortSignal) => api<Obj>(bizPath(bid, '/stock/barcode/lookup'), { query: { code: code.trim() }, signal })
export const assignBarcode = (bid: string, itemId: string, barcode: string) => api<Obj>(bizPath(bid, `/catalog-items/${itemId}/barcode`), { method: 'PATCH', body: { barcode: barcode.trim() } })
export const barcodeLabel = (bid: string, itemId: string) => api<Obj>(bizPath(bid, `/stock/barcode/${itemId}`))
export const barcodeLabelBatch = async (bid: string, ids: string[]) => {
  const out: Obj[] = []
  for (let i = 0; i < ids.length; i += 500) out.push(...((await api<{ labels?: Obj[] }>(bizPath(bid, '/stock/barcode/batch'), { method: 'POST', body: { item_ids: ids.slice(i, i + 500) } })).labels ?? []))
  return out
}
export const isNotFound = (e: unknown) => e instanceof ApiError && e.status === 404

/** Recent scans, stored locally like barcode_recent_scans_v1. */
export interface RecentScan { id: string; name: string; code: string }
const KEY = 'barcode_recent_scans_v1'
export function loadRecentScans(max = 10): RecentScan[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    if (!Array.isArray(raw)) return []
    return raw.flatMap((e) => (e && typeof e === 'object' ? [{ id: String((e as Obj).id ?? ''), name: String((e as Obj).name ?? ''), code: String((e as Obj).code ?? '') }] : typeof e === 'string' ? [{ id: '', name: e, code: e }] : [])).filter((r) => r.code).slice(0, max)
  } catch { return [] }
}
export function pushRecentScan(r: RecentScan, max = 10) {
  const next = [r, ...loadRecentScans(max + 5).filter((x) => x.code !== r.code)].slice(0, max)
  localStorage.setItem(KEY, JSON.stringify(next))
}
