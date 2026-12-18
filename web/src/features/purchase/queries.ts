import { useInfiniteQuery, type QueryClient } from '@tanstack/react-query'
import { useBusinessId } from '@/auth/session'
import { toApiDate, useAnalyticsRange } from '@/state/analyticsRange'
import { HISTORY_FETCH_LIMIT, listTradePurchases } from './api'
import { parseTradePurchase, type TradePurchase } from './domain/tradePurchase'
import { tradeListApiStatus, useHistoryFilters } from './state/historyFilters'

export const purchaseKeys = {
  all: (bid: string) => ['trade-purchases', bid] as const,
  history: (bid: string, status: string | null, from: string, to: string) => ['trade-purchases', bid, 'history', status, from, to] as const,
  detail: (bid: string, id: string) => ['trade-purchases', bid, 'detail', id] as const,
}

/** TradePurchasesListNotifier: first page 100, loadMore appends 100 while the last page was full. */
export function usePurchaseHistory() {
  const bid = useBusinessId()
  const primary = useHistoryFilters((s) => s.primary)
  const secondary = useHistoryFilters((s) => s.secondary)
  const advFrom = useHistoryFilters((s) => s.dateFrom)
  const advTo = useHistoryFilters((s) => s.dateTo)
  const range = useAnalyticsRange((s) => s.range)
  const status = tradeListApiStatus(primary, secondary)
  const from = toApiDate(advFrom ?? range.from)
  const to = toApiDate(advTo ?? range.to)
  const q = useInfiniteQuery({
    queryKey: purchaseKeys.history(bid, status, from, to),
    enabled: !!bid,
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) =>
      (await listTradePurchases(bid, { limit: HISTORY_FETCH_LIMIT, offset: pageParam, status, purchaseFrom: from, purchaseTo: to, signal })).map(parseTradePurchase),
    getNextPageParam: (last, pages) => (last.length >= HISTORY_FETCH_LIMIT ? pages.reduce((n, p) => n + p.length, 0) : undefined),
    staleTime: 30_000,
  })
  const items: TradePurchase[] = q.data?.pages.flat() ?? []
  return { ...q, items }
}

export const invalidatePurchases = (qc: QueryClient, bid: string) => qc.invalidateQueries({ queryKey: purchaseKeys.all(bid) })
