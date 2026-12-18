/** Port of the purchaseHistory* StateProviders in core/providers/trade_purchases_provider.dart. */
import { create } from 'zustand'
import type { PackKindFilter } from '../domain/packDisplay'

export interface HistoryFilterState {
  primary: string
  secondary: string | null
  undeliveredSort: boolean
  search: string
  supplierContains: string | null
  brokerContains: string | null
  packKind: PackKindFilter | null
  dateFrom: Date | null
  dateTo: Date | null
  /** Watched by the Dart page but not applied by its sort pipeline; kept for parity. */
  sortNewestFirst: boolean
  valueSort: 'high' | 'low' | null
  selectedId: string | null
  set: (patch: Partial<Omit<HistoryFilterState, 'set' | 'clearAdvanced' | 'clearAll'>>) => void
  clearAdvanced: () => void
  clearAll: () => void
}

const ADV_CLEAR = { supplierContains: null, brokerContains: null, packKind: null, dateFrom: null, dateTo: null }

export const useHistoryFilters = create<HistoryFilterState>((set) => ({
  primary: 'all',
  secondary: null,
  undeliveredSort: false,
  search: '',
  ...ADV_CLEAR,
  sortNewestFirst: true,
  valueSort: null,
  selectedId: null,
  set: (patch) => set(patch),
  clearAdvanced: () => set(ADV_CLEAR),
  clearAll: () => set({ ...ADV_CLEAR, search: '', primary: 'all', secondary: null }),
}))

export const hasAdvancedFilters = (s: HistoryFilterState) =>
  !!s.supplierContains?.trim() || !!s.brokerContains?.trim() || !!s.packKind || s.dateFrom !== null || s.dateTo !== null

/** _tradeListApiStatus: only these reach the API; everything else is a client filter. */
export function tradeListApiStatus(primary: string, secondary: string | null): string | null {
  const sec = secondary?.trim().toLowerCase()
  if (sec === 'overdue') return 'overdue'
  if (sec === 'pending') return null // listTradePurchases drops 'pending' (allowed: draft, due_soon, overdue, paid)
  const p = primary.trim().toLowerCase()
  if (p === 'paid' || p === 'draft' || p === 'due_soon') return p
  return null
}

export const ROUTE_PRIMARY_FILTERS = new Set([
  'all', 'draft', 'due', 'paid', 'due_soon', 'pending_delivery', 'received', 'delivery_stuck', 'delivery_stale',
  'delivery_dispatched', 'delivery_arrived', 'delivery_commit',
])

export function filterFromDeliveryStatus(raw: string | null): string | null {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'dispatched': case 'in_transit': return 'delivery_dispatched'
    case 'arrived': case 'staff_verifying': return 'delivery_arrived'
    case 'staff_verified': case 'partial': return 'delivery_commit'
    case 'stock_committed': return 'received'
    case 'pending': return 'pending_delivery'
    default: return null
  }
}

/** _syncFilterFromRoute */
export function filtersFromRoute(params: URLSearchParams): Pick<HistoryFilterState, 'primary' | 'secondary'> & { undeliveredSort?: boolean } {
  const mapped = filterFromDeliveryStatus(params.get('delivery_status'))
  const q = params.get('filter')
  const f = (mapped ?? (q ? q : 'all')).toLowerCase()
  if (f === 'pending' || f === 'overdue') return { primary: 'all', secondary: f }
  if (f === 'paid') return { primary: 'paid', secondary: null }
  if (f === 'due_today' || f === 'due_soon') return { primary: 'due', secondary: null }
  const primary = ROUTE_PRIMARY_FILTERS.has(f) ? f : 'all'
  return { primary, secondary: null, undeliveredSort: ['pending_delivery', 'delivery_stuck', 'delivery_stale'].includes(primary) }
}
