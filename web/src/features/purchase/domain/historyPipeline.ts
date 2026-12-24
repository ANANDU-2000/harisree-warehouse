/** Port of purchaseHistoryVisibleSortedForRef + helpers in purchase_home_page.dart. */
import { catalogFuzzyRank } from '@/lib/fuzzy'
import { daysBetween, isStalePending, undeliveredDaysSincePurchase } from './deliveryAging'
import { matchesPackKindFilter, type PackKindFilter } from './packDisplay'
import {
  deliveryOf, deliveryReadyForOwnerCommit, isDeliveryCommitted, itemsSummary, statusOf, type PurchaseStatus, type TradePurchase,
} from './tradePurchase'

const dd = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })

export function purchaseSearchHaystack(p: TradePurchase): string {
  const parts = [p.id, p.humanId, p.invoiceNumber ?? '', dd(p.purchaseDate), p.supplierName ?? '', p.brokerName ?? '']
  for (const l of p.lines) {
    parts.push(l.itemName, l.itemName.replace(/[\s_-]/g, '').toLowerCase())
    if (l.itemCode?.trim()) parts.push(l.itemCode)
  }
  parts.push(itemsSummary(p))
  return parts.join(' ')
}

export function filterBySearch(base: TradePurchase[], q: string): TradePurchase[] {
  const sq = q.trim()
  if (!sq) return base
  return catalogFuzzyRank(sq, base, purchaseSearchHaystack, { minScore: sq.length <= 1 ? 8 : 22, limit: 400 })
}

export function matchesDuePrimary(p: TradePurchase): boolean {
  const st = statusOf(p)
  if (st === 'paid' || st === 'draft' || st === 'cancelled' || st === 'deleted') return false
  if (st === 'overdue' || st === 'due_soon') return true
  return p.remaining > 1e-6 && (st === 'confirmed' || st === 'partially_paid' || st === 'saved')
}

export function businessPriority(p: TradePurchase): number {
  const st = statusOf(p)
  if (st === 'overdue') return 0
  if (p.dueDate && daysBetween(new Date(), p.dueDate) === 0 && st !== 'paid' && st !== 'cancelled') return 1
  if (!isDeliveryCommitted(p) && st !== 'paid' && st !== 'cancelled' && st !== 'draft') return 2
  if (st === 'draft') return 3
  return 4
}

export function showQuickDeliver(p: TradePurchase): boolean {
  const st = statusOf(p)
  return st !== 'deleted' && st !== 'cancelled' && st !== 'draft' && deliveryOf(p) !== 'cancelled' && !isDeliveryCommitted(p)
}
export function showQuickPaid(p: TradePurchase): boolean {
  const st = statusOf(p)
  return st !== 'deleted' && st !== 'cancelled' && st !== 'draft' && st !== 'paid'
}

export const HISTORY_PAYMENT_CHIP_LABEL: Record<PurchaseStatus, string> = {
  paid: 'Paid', overdue: 'Overdue', draft: 'Draft', due_soon: 'Due soon', partially_paid: 'Partial', saved: 'Saved',
  confirmed: 'Unpaid', cancelled: 'Cancelled', deleted: 'Deleted', unknown: '—',
}

export interface PipelineInput {
  primary: string
  secondary: string | null
  undeliveredSort: boolean
  supplierContains: string | null
  brokerContains: string | null
  packKind: PackKindFilter | null
  search: string
  pendingDeleteIds?: Set<string>
}

const inactive = (p: TradePurchase) => { const st = statusOf(p); return st === 'deleted' || st === 'cancelled' }
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function visibleSorted(items: TradePurchase[], f: PipelineInput): TradePurchase[] {
  let v = items
  switch (f.primary) {
    case 'due': v = v.filter(matchesDuePrimary); break
    case 'draft': v = v.filter((p) => statusOf(p) === 'draft'); break
    case 'pending_delivery':
      v = v.filter((p) => !inactive(p) && !isDeliveryCommitted(p) && deliveryOf(p) !== 'cancelled' && !isStalePending(p)); break
    case 'delivery_stale':
      v = v.filter((p) => !inactive(p) && !isDeliveryCommitted(p) && deliveryOf(p) !== 'cancelled' && isStalePending(p)); break
    case 'delivery_dispatched': v = v.filter((p) => ['dispatched', 'in_transit'].includes(deliveryOf(p))); break
    case 'delivery_arrived': v = v.filter((p) => ['arrived', 'staff_verifying'].includes(deliveryOf(p))); break
    case 'delivery_commit': v = v.filter((p) => deliveryReadyForOwnerCommit(deliveryOf(p))); break
    case 'received': v = v.filter(isDeliveryCommitted); break
    case 'delivery_stuck': v = v.filter((p) => !isDeliveryCommitted(p) && !inactive(p) && undeliveredDaysSincePurchase(p) >= 6); break
  }
  if (f.secondary === 'pending') v = v.filter((p) => statusOf(p) === 'confirmed')
  else if (f.secondary === 'overdue') v = v.filter((p) => statusOf(p) === 'overdue')
  const sup = f.supplierContains?.trim().toLowerCase()
  const br = f.brokerContains?.trim().toLowerCase()
  if (sup || br || f.packKind) {
    v = v.filter((p) => {
      if (sup && !(p.supplierName ?? '').toLowerCase().includes(sup)) return false
      if (br && !(p.brokerName ?? '').toLowerCase().includes(br)) return false
      return matchesPackKindFilter(p, f.packKind)
    })
  }
  if (f.pendingDeleteIds?.size) v = v.filter((p) => !f.pendingDeleteIds!.has(p.id))
  const out = [...filterBySearch(v, f.search)]

  if (f.undeliveredSort) {
    const age = (p: TradePurchase) => {
      if (isDeliveryCommitted(p)) return -1
      const st = statusOf(p)
      if (st === 'deleted' || st === 'cancelled' || st === 'paid') return -1
      return undeliveredDaysSincePurchase(p)
    }
    return out.sort((a, b) => {
      const aa = age(a), ab = age(b)
      if (aa > -1 && ab > -1) return ab - aa
      if (aa > -1) return -1
      if (ab > -1) return 1
      const pa = businessPriority(a), pb = businessPriority(b)
      if (pa !== pb) return pa - pb
      return b.purchaseDate.getTime() - a.purchaseDate.getTime()
    })
  }
  return out.sort((a, b) => {
    const pa = businessPriority(a), pb = businessPriority(b)
    if (pa !== pb) return pa - pb
    if (pa === 0 || pa === 2) return undeliveredDaysSincePurchase(b) - undeliveredDaysSincePurchase(a)
    const dt = b.purchaseDate.getTime() - a.purchaseDate.getTime()
    return dt !== 0 ? dt : cmpStr(b.humanId, a.humanId)
  })
}

/** purchaseAlertsProvider overdue count. */
export const overdueCount = (list: TradePurchase[]) => list.filter((p) => statusOf(p) === 'overdue').length

/** purchase_history_grouping.dart */
export function dateGroupLabel(date: Date): string {
  const diff = daysBetween(date, new Date())
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  if (diff <= 7) return 'This week'
  const now = new Date()
  if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth())
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  return date.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
}
const groupKey = (l: string) => ({ Today: 0, Yesterday: 1, 'This week': 2 })[l] ?? 3

export type HistoryEntry = { kind: 'header'; label: string } | { kind: 'row'; purchase: TradePurchase }
export function buildGroupedHistory(purchases: TradePurchase[]): HistoryEntry[] {
  const buckets = new Map<string, TradePurchase[]>()
  for (const p of purchases) {
    const k = dateGroupLabel(p.purchaseDate)
    if (!buckets.has(k)) buckets.set(k, [])
    buckets.get(k)!.push(p)
  }
  const keys = [...buckets.keys()].sort((a, b) => groupKey(a) - groupKey(b) || cmpStr(a, b))
  const out: HistoryEntry[] = []
  for (const k of keys) {
    out.push({ kind: 'header', label: k })
    const rows = buckets.get(k)!.sort((a, b) => b.purchaseDate.getTime() - a.purchaseDate.getTime())
    rows.forEach((purchase) => out.push({ kind: 'row', purchase }))
  }
  return out
}

/** _histCsvCell */
export function csvCell(raw: string): string {
  const s = raw.replace(/\r\n/g, ' ').replace(/\n/g, ' ').trim()
  return s.includes(',') || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s
}
export function exportCsv(pick: TradePurchase[]): string {
  const lines = ['human_id,purchase_date,supplier,total_inr,remaining_inr,status']
  for (const p of pick) {
    const d = p.purchaseDate
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    lines.push(`${csvCell(p.humanId)},${iso},${csvCell(p.supplierName ?? '')},${p.totalAmount.toFixed(2)},${p.remaining.toFixed(2)},${csvCell(p.derivedStatus)}`)
  }
  return lines.join('\n') + '\n'
}
