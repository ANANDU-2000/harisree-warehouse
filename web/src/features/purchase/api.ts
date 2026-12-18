/** Port of core/api/hexa_api_purchase.dart calls used by the purchase screens. */
import { api, bizPath } from '@/api/client'

export const TRADE_PURCHASES_API_MAX_LIMIT = 50
/** kTradePurchasesHistoryFetchLimit */
export const HISTORY_FETCH_LIMIT = 100
const ALLOWED_STATUS = new Set(['draft', 'due_soon', 'overdue', 'paid'])

export interface ListTradePurchasesArgs {
  limit?: number
  offset?: number
  status?: string | null
  q?: string | null
  supplierId?: string | null
  brokerId?: string | null
  catalogItemId?: string | null
  purchaseFrom?: string | null
  purchaseTo?: string | null
  includeLines?: boolean
  signal?: AbortSignal
}

export type Row = Record<string, unknown>

/** listTradePurchases: pages through the API's 50-row cap until `limit` rows or a short page. */
export async function listTradePurchases(businessId: string, a: ListTradePurchasesArgs = {}): Promise<Row[]> {
  const s = a.status?.trim().toLowerCase()
  const status = s && ALLOWED_STATUS.has(s) ? s : undefined
  let remaining = Math.max(1, a.limit ?? 20)
  let offset = a.offset ?? 0
  const out: Row[] = []
  while (remaining > 0) {
    const pageSize = Math.min(remaining, TRADE_PURCHASES_API_MAX_LIMIT)
    const page = await api<Row[]>(bizPath(businessId, '/trade-purchases'), {
      signal: a.signal,
      query: {
        limit: pageSize,
        offset,
        include_lines: a.includeLines ?? false,
        status,
        q: a.q?.trim() || undefined,
        supplier_id: a.supplierId?.trim() || undefined,
        broker_id: a.brokerId?.trim() || undefined,
        catalog_item_id: a.catalogItemId?.trim() || undefined,
        purchase_from: a.purchaseFrom || undefined,
        purchase_to: a.purchaseTo || undefined,
      },
    })
    if (!page.length) break
    out.push(...page)
    if (page.length < pageSize) break
    offset += page.length
    remaining -= page.length
  }
  return out
}

export const getTradePurchase = (businessId: string, id: string, signal?: AbortSignal) =>
  api<Row>(bizPath(businessId, `/trade-purchases/${id}`), { signal })

export const markPurchasePaid = (businessId: string, id: string, body: { paid_amount?: string; paid_at?: string } = {}) =>
  api<Row>(bizPath(businessId, `/trade-purchases/${id}/mark-paid`), { method: 'POST', body })

export const deleteTradePurchase = (businessId: string, id: string) =>
  api<void>(bizPath(businessId, `/trade-purchases/${id}`), { method: 'DELETE' })

/* ---- detail actions (hexa_api_purchase.dart) ---- */
const tp = (bid: string, id: string, sub = '') => bizPath(bid, `/trade-purchases/${id}${sub}`)
const opt = (v: string) => (v.trim() ? v.trim() : undefined)

export const dispatchPurchase = (bid: string, id: string, b: { truckNumber: string; driverContact: string; dispatchNote: string; markInTransit: boolean }) =>
  api<Row>(tp(bid, id, '/dispatch'), {
    method: 'POST',
    body: { truck_number: opt(b.truckNumber), driver_contact: opt(b.driverContact), dispatch_note: opt(b.dispatchNote), mark_in_transit: b.markInTransit },
  })

export const arrivePurchase = (bid: string, id: string, b: { notes?: string; truckNumber?: string; driverContact?: string } = {}) =>
  api<Row>(tp(bid, id, '/arrive'), { method: 'POST', body: { notes: b.notes?.trim() || undefined, truck_number: b.truckNumber?.trim() || undefined, driver_contact: b.driverContact?.trim() || undefined } })

export interface VerifyLineIn { line_id: string; received_qty: number; damaged_qty: number; return_qty: number }
export const verifyPurchaseDelivery = (bid: string, id: string, lines: VerifyLineIn[], notes: string) =>
  api<Row>(tp(bid, id, '/verify'), { method: 'POST', body: { lines, notes: opt(notes) } })

/** markPurchaseDelivered(isDelivered: false) — revert delivery & stock. */
export const revertPurchaseDelivery = (bid: string, id: string) =>
  api<Row>(tp(bid, id, '/delivery'), { method: 'PATCH', body: { is_delivered: false } })

export const patchPurchasePayment = (bid: string, id: string, paidAmount: number) =>
  api<Row>(tp(bid, id, '/payment'), { method: 'PATCH', body: { paid_amount: paidAmount.toFixed(2) } })

export interface DamageReportIn {
  item_name: string
  qty_damaged: number
  damage_type?: string
  catalog_item_id?: string | null
  unit?: string | null
  reason?: string | null
  notes?: string | null
  emit_notification: boolean
  damaged_items_in_batch: number
}
export const listPurchaseDamageReports = (bid: string, id: string) => api<Row[]>(tp(bid, id, '/damage-reports'))
export const createPurchaseDamageReport = (bid: string, id: string, b: DamageReportIn) => {
  const body: Record<string, unknown> = { item_name: b.item_name.trim(), qty_damaged: b.qty_damaged, emit_notification: b.emit_notification, damaged_items_in_batch: b.damaged_items_in_batch }
  if (b.damage_type) body.damage_type = b.damage_type
  if (b.catalog_item_id) body.catalog_item_id = b.catalog_item_id
  if (b.unit?.trim()) body.unit = b.unit.trim()
  if (b.reason) body.reason = b.reason
  if (b.notes?.trim()) body.notes = b.notes.trim()
  return api<Row>(tp(bid, id, '/damage-reports'), { method: 'POST', body })
}
export const patchDamageReportStatus = (bid: string, reportId: string, status: string) =>
  api<Row>(bizPath(bid, `/damage-reports/${reportId}`), { method: 'PATCH', body: { status } })
