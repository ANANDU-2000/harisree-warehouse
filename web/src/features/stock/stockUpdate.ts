/**
 * Stock write APIs + form logic — ports of quick_stock_action_sheet.dart, core/stock/stock_version_retry.dart,
 * hexa_api_stock.dart (getStockItem, patchStockItemWithRetry, recordPhysicalStockCount, undoLastStockChange,
 * setOpeningStock) and widgets/opening_stock_set_sheet.dart.
 */
import { api, ApiError, bizPath } from '@/api/client'
import { formatStockQtyForUnit, type Obj } from './stockList'

export type StockUpdateMode = 'physical' | 'system'

/** _kReasonChips (label, adjustment_type). */
export const REASON_CHIPS: [string, string][] = [
  ['Physical count', 'verification'], ['Sale', 'sale'], ['Damage', 'damaged'], ['Correction', 'correction'], ['Wastage', 'damaged'],
]
export const STALE_STOCK_MESSAGE = 'Stock was updated by another user. Please review and try again.'
export const INTEGRITY_MESSAGE = 'Database schema not up to date. Ask owner to update the server.'

export const getStockItem = (bid: string, itemId: string) => api<Obj>(bizPath(bid, `/stock/${itemId}`))
export const recordPhysicalCount = (bid: string, itemId: string, countedQty: number, notes: string, idempotencyKey: string) =>
  api<Obj>(bizPath(bid, `/stock/${itemId}/physical-count`), { method: 'POST', body: { counted_qty: countedQty, ...(notes.trim() ? { notes: notes.trim() } : {}), idempotency_key: idempotencyKey } })
export const patchStockItem = (bid: string, itemId: string, body: { new_qty: number; adjustment_type: string; reason?: string; last_seen_stock_version?: number | null; idempotency_key: string }, force = false) =>
  api<Obj>(bizPath(bid, `/stock/${itemId}`), { method: 'PATCH', body, query: force ? { force: 'true' } : undefined })
export const undoLastStockChange = (bid: string, itemId: string) => api<Obj>(bizPath(bid, `/stock/${itemId}/undo-last`), { method: 'POST', body: {} })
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

const n = (v: unknown) => { const x = typeof v === 'number' ? v : Number(v); return Number.isFinite(x) ? x : 0 }
const nn = (v: unknown): number | null => { if (v == null || v === '') return null; const x = Number(v); return Number.isFinite(x) ? x : null }

export const sheetUnit = (it: Obj) => { const u = String(it.stock_unit ?? it.unit ?? '').trim(); return u || 'piece' }
/** _seedQtyForMode: physical seeds from last count (≥0), else system qty. */
export function seedQty(it: Obj, mode: StockUpdateMode): number {
  if (mode === 'physical') { const p = nn(it.physical_stock_qty); if (p != null && p >= 0) return p }
  return n(it.current_stock)
}
/** _parseEnteredQty: commas stripped, finite, ≥ 0. */
export function parseEnteredQty(text: string): number | null {
  const t = text.trim().replaceAll(',', '')
  if (!t) return null
  const v = Number(t)
  return Number.isFinite(v) && v >= 0 ? v : null
}
export const qtyErrorText = (text: string) => (parseEnteredQty(text) != null ? null : text.trim() ? 'Enter a valid quantity' : 'Enter a quantity')
/** Composite reason sent to the API: "label — note". */
export const composeReason = (label: string, note: string) => (note.trim() ? `${label} — ${note.trim()}` : label)

/** stockDisplayPrimary: "8 bags" / "1 box" / "12.5 kg". */
export function stockDisplayPrimary(qty: number, unit: string): string {
  const u = unit.trim().toLowerCase()
  const label = u === 'sack' ? 'bag' : u
  const r = Math.round(qty)
  const q = Math.abs(qty - r) < 0.001 ? String(r) : qty.toFixed(2).replace(/0$/, '')
  if (!label) return q
  const plural = label === 'bag' ? (qty === 1 ? 'bag' : 'bags') : label === 'box' ? (qty === 1 ? 'box' : 'boxes') : label === 'tin' ? (qty === 1 ? 'tin' : 'tins') : label
  return `${q} ${plural}`
}
/** _lastPhysicalLabel. */
export function lastPhysicalLabel(it: Obj): string | null {
  const phys = nn(it.physical_stock_qty)
  if (phys == null) return null
  const unit = sheetUnit(it)
  const diff = nn(it.physical_stock_difference_qty)
  const part = diff != null && Math.abs(diff) > 0.001 ? ` (${diff >= 0 ? '+' : ''}${formatStockQtyForUnit(unit, diff)} diff)` : ''
  return `Last physical: ${formatStockQtyForUnit(unit, phys)} ${unit.toUpperCase()}${part}`
}
/** _historyLabel ('d MMM · HH:mm'). */
export function historyLabel(it: Obj): string | null {
  const by = String(it.last_stock_updated_by ?? '').trim()
  const raw = String(it.last_stock_updated_at ?? '').trim()
  let when: string | null = null
  if (raw) {
    const t = Date.parse(raw)
    if (!Number.isNaN(t)) {
      const d = new Date(t)
      when = `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })} · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    }
  }
  if (by && when) return `History: last system edit by ${by} · ${when}`
  if (by) return `History: last system edit by ${by}`
  if (when) return `History: last system edit · ${when}`
  return null
}
/** _approvalNote (sessionIsPrivilegedStockRole). */
export function approvalNote(role: string | null | undefined, superAdmin = false): string {
  if (role == null) return 'Approval: sign in again before saving system stock.'
  const r = role.toLowerCase()
  if (superAdmin || ['owner', 'admin', 'super_admin', 'manager'].includes(r)) return 'Approval: applies immediately (owner/manager). Undo available for 15 min.'
  return 'Approval: owner is notified when staff updates system stock.'
}
/** _DifferenceBanner text. */
export function differenceText(label: string, emptyHint: string, entered: number | null, baseline: number, baselineName: string, unit: string): { text: string; sign: -1 | 0 | 1 } {
  if (entered == null) return { text: emptyHint, sign: 0 }
  const d = entered - baseline
  const ul = unit.toUpperCase()
  const sign = Math.abs(d) < 0.001 ? 0 : d > 0 ? 1 : -1
  return {
    sign,
    text: `${label}: ${d > 0.001 ? '+' : ''}${formatStockQtyForUnit(unit, d)} ${ul}  (entered ${formatStockQtyForUnit(unit, entered)} − ${baselineName} ${formatStockQtyForUnit(unit, baseline)})`,
  }
}
/** _itemIsFresh: current_stock known and updated < 5 min ago. */
export function itemIsFresh(it: Obj, now = Date.now()) {
  if (it.current_stock == null) return false
  const t = Date.parse(String(it.last_stock_updated_at ?? ''))
  return !Number.isNaN(t) && now - t < 5 * 60_000
}

/** Opening stock sheet validation (locked + changed → reason required). */
export function validateOpening(text: string, current: number, locked: boolean, reason: string): { qty: number | null; qtyError: string | null; reasonError: string | null } {
  const v = Number(text.trim().replaceAll(',', ''))
  if (!text.trim() || !Number.isFinite(v) || v < 0) return { qty: null, qtyError: 'Enter a valid opening stock quantity', reasonError: null }
  if (locked && Math.abs(v - current) > 0.001 && !reason.trim()) return { qty: null, qtyError: null, reasonError: 'Reason is required when updating locked opening stock' }
  return { qty: v, qtyError: null, reasonError: null }
}

/** Which update sheet is open (rendered once by StockPage); set by row actions, detail pane. */
import { create } from 'zustand'
export interface StockUpdateRequest { item: Obj; mode?: StockUpdateMode; allowSystem?: boolean; skipInitialRefresh?: boolean }
export const useStockUpdateUi = create<{ req: StockUpdateRequest | null; open: (r: StockUpdateRequest) => void; close: () => void; opening: Obj | null; openOpening: (it: Obj | null) => void }>((set) => ({
  req: null, opening: null,
  open: (req) => set({ req }),
  close: () => set({ req: null }),
  openOpening: (opening) => set({ opening }),
}))
