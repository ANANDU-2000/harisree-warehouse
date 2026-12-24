/** Stock write APIs and the store that opens the item card. */
import { create } from 'zustand'
import type { QueryClient } from '@tanstack/react-query'
import { api, ApiError, bizPath } from '@/api/client'
import type { Obj } from './stockList'

export const STALE_STOCK_MESSAGE = 'Stock was updated by another user. Please review and try again.'
export const INTEGRITY_MESSAGE = 'Database schema not up to date. Ask owner to update the server.'

export const getStockItem = (bid: string, itemId: string) => api<Obj>(bizPath(bid, `/stock/${itemId}`))
export const recordPhysicalCount = (bid: string, itemId: string, countedQty: number, notes: string, idempotencyKey: string) =>
  api<Obj>(bizPath(bid, `/stock/${itemId}/physical-count`), { method: 'POST', body: { counted_qty: countedQty, ...(notes.trim() ? { notes: notes.trim() } : {}), idempotency_key: idempotencyKey } })
export const patchStockItem = (bid: string, itemId: string, body: { new_qty: number; adjustment_type: string; reason?: string; last_seen_stock_version?: number | null; idempotency_key: string }, force = false) =>
  api<Obj>(bizPath(bid, `/stock/${itemId}`), { method: 'PATCH', body, query: force ? { force: 'true' } : undefined })
export const undoLastStockChange = (bid: string, itemId: string) => api<Obj>(bizPath(bid, `/stock/${itemId}/undo-last`), { method: 'POST', body: {} })
export const undoCount = (bid: string, itemId: string, countId: string) => api<void>(bizPath(bid, `/stock/${itemId}/physical-count/${countId}`), { method: 'DELETE' })
export const patchReorderLevel = (bid: string, itemId: string, level: number) => api<Obj>(bizPath(bid, `/catalog-items/${itemId}`), { method: 'PATCH', body: { reorder_level: level } })
export const setOpeningStock = (bid: string, itemId: string, b: { qty: number; override: boolean; reason?: string | null; notes?: string | null; idempotency_key: string }) =>
  api<Obj>(bizPath(bid, `/stock/${itemId}/opening-stock`), {
    method: 'POST',
    body: { qty: b.qty, override: b.override, ...(b.reason?.trim() ? { reason: b.reason.trim() } : {}), ...(b.notes?.trim() ? { notes: b.notes.trim() } : {}), idempotency_key: b.idempotency_key },
  })

export class StaleStockConflict extends Error {
  constructor(readonly currentVersion: number) { super(STALE_STOCK_MESSAGE) }
}
export class StockIntegrityError extends Error {
  constructor() { super(INTEGRITY_MESSAGE) }
}
const detailOf = (e: unknown) => (e instanceof ApiError && e.status === 409 ? e.detail : undefined)
export function parseIntegrityError(e: unknown): StockIntegrityError | null {
  const d = detailOf(e)
  if (d == null) return null
  if (typeof d === 'string' && d.trim() === 'integrity_error') return new StockIntegrityError()
  if (typeof d === 'object' && (d as Obj).code === 'integrity_error') return new StockIntegrityError()
  return null
}
export function parseStaleConflict(e: unknown): StaleStockConflict | null {
  if (e instanceof StaleStockConflict) return e
  const d = detailOf(e)
  if (!d || typeof d !== 'object') return null
  const o = d as Obj
  if (o.code !== 'STALE_STOCK_VERSION' && o.code !== 'STOCK_VERSION_CONFLICT') return null
  const v = Number(o.stock_version ?? o.current_version)
  return Number.isFinite(v) ? new StaleStockConflict(v) : null
}
export const stockVersionOf = (it: Obj): number | null => { const v = Number(it.stock_version); return it.stock_version != null && Number.isFinite(v) ? Math.trunc(v) : null }

/** runWithStockVersionRetry (3 attempts; refresh version on STALE_STOCK_VERSION). */
export async function runWithStockVersionRetry<T>(op: (version: number | null) => Promise<T>, initialVersion: number | null, refreshVersion?: () => Promise<number | null>, maxAttempts = 3): Promise<T> {
  let version = initialVersion
  for (let attempt = 0; ; attempt++) {
    try {
      return await op(version)
    } catch (e) {
      const integrity = parseIntegrityError(e)
      if (integrity) throw integrity
      const stale = parseStaleConflict(e)
      if (!stale) throw e
      if (attempt >= maxAttempts - 1) throw stale
      version = (await refreshVersion?.()) ?? stale.currentVersion
    }
  }
}
/** patchStockItemWithRetry. */
export function patchStockItemWithRetry(bid: string, itemId: string, b: { newQty: number; adjustmentType: string; reason: string; version: number | null; idempotencyKey: string }) {
  return runWithStockVersionRetry(
    (v) => patchStockItem(bid, itemId, { new_qty: b.newQty, adjustment_type: b.adjustmentType, reason: b.reason || undefined, last_seen_stock_version: v, idempotency_key: b.idempotencyKey }),
    b.version,
    async () => stockVersionOf(await getStockItem(bid, itemId)),
  )
}

/* ---------------- form logic ---------------- */

/** _parseEnteredQty: commas stripped, finite, ≥ 0. */
export function parseEnteredQty(text: string): number | null {
  const t = text.trim().replaceAll(',', '')
  if (!t) return null
  const v = Number(t)
  return Number.isFinite(v) && v >= 0 ? v : null
}
/** Opening stock sheet validation (locked + changed → reason required). */
export function validateOpening(text: string, current: number, locked: boolean, reason: string): { qty: number | null; qtyError: string | null; reasonError: string | null } {
  const v = Number(text.trim().replaceAll(',', ''))
  if (!text.trim() || !Number.isFinite(v) || v < 0) return { qty: null, qtyError: 'Enter a valid opening stock quantity', reasonError: null }
  if (locked && Math.abs(v - current) > 0.001 && !reason.trim()) return { qty: null, qtyError: null, reasonError: 'Reason is required when updating locked opening stock' }
  return { qty: v, qtyError: null, reasonError: null }
}

/** Refetch stock and Home at once; every other page follows from the write listener in queryClient. */
export function invalidateStockSurfaces(qc: QueryClient, bid: string) {
  void qc.invalidateQueries({ queryKey: ['stock', bid] })
  void qc.invalidateQueries({ queryKey: ['home', bid] })
}

/** Which item card or opening-stock sheet is open. StockSheets (app shell) renders it. */
/** The number to open ready for typing. */
export type CardField = 'system' | 'physical'
export const useItemCard = create<{ item: Obj | null; field: CardField | null; open: (item: Obj, field?: CardField) => void; close: () => void; opening: Obj | null; openOpening: (it: Obj | null) => void }>((set) => ({
  item: null, field: null, opening: null,
  open: (item, field) => set({ item, field: field ?? null }),
  close: () => set({ item: null, field: null }),
  openOpening: (opening) => set({ opening }),
}))
