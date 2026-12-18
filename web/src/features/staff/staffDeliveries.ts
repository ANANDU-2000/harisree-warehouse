/** Port of staff_home_providers.dart: groupStaffDeliverySections / staffDeliveryNeedsAction. */
import { useQuery } from '@tanstack/react-query'
import { useBusinessId } from '@/auth/session'
import { listTradePurchases } from '@/features/purchase/api'
import { deliveryOf, isDeliveryCommitted, parsePurchaseStatus, parseTradePurchase, type TradePurchase } from '@/features/purchase/domain/tradePurchase'
import { formatStockQtyNumber } from '@/features/stock/stockList'

export interface StaffDeliverySections { dispatched: TradePurchase[]; arrived: TradePurchase[]; pendingVerification: TradePurchase[] }
export const staffSectionsTotal = (s: StaffDeliverySections) => s.dispatched.length + s.arrived.length + s.pendingVerification.length

const inactive = (p: TradePurchase) => {
  const st = parsePurchaseStatus(p.derivedStatus)
  return st === 'deleted' || st === 'cancelled'
}

export function staffDeliveryNeedsAction(p: TradePurchase): boolean {
  if (inactive(p) || isDeliveryCommitted(p)) return false
  const ds = deliveryOf(p)
  if (['pending', 'dispatched', 'in_transit', 'arrived', 'staff_verifying'].includes(ds)) return true
  return p.isDelivered
}

export function groupStaffDeliverySections(list: TradePurchase[]): StaffDeliverySections {
  const dispatched: TradePurchase[] = []
  const arrived: TradePurchase[] = []
  const pendingVerification: TradePurchase[] = []
  for (const p of list) {
    if (inactive(p) || isDeliveryCommitted(p)) continue
    const ds = deliveryOf(p)
    if (ds === 'pending' || ds === 'dispatched' || ds === 'in_transit') dispatched.push(p)
    else if (ds === 'staff_verified' || ds === 'partial') pendingVerification.push(p)
    else if (ds === 'arrived' || ds === 'staff_verifying' || p.isDelivered || staffDeliveryNeedsAction(p)) arrived.push(p)
  }
  const cmp = (a: TradePurchase, b: TradePurchase) => a.purchaseDate.getTime() - b.purchaseDate.getTime()
  return { dispatched: dispatched.sort(cmp), arrived: arrived.sort(cmp), pendingVerification: pendingVerification.sort(cmp) }
}

/** "50 BAG · 10 KG" (units upper-cased), '—' when no lines. */
export function bagsQtySummary(p: TradePurchase): string {
  const by = new Map<string, number>()
  for (const l of p.lines) { const u = l.unit.trim().toUpperCase(); by.set(u, (by.get(u) ?? 0) + l.qty) }
  if (!by.size) return '—'
  return [...by].map(([u, q]) => `${formatStockQtyNumber(q)} ${u}`).join(' · ')
}
export const totalLineQty = (p: TradePurchase) => p.lines.reduce((s, l) => s + l.qty, 0)

export const staffDeliveryKey = (bid: string) => ['trade-purchases', bid, 'staff-deliveries'] as const

export function useStaffDeliveries() {
  const bid = useBusinessId()
  return useQuery({
    queryKey: staffDeliveryKey(bid),
    enabled: !!bid,
    staleTime: 30_000,
    queryFn: async ({ signal }) => (await listTradePurchases(bid, { limit: 50, includeLines: true, signal })).map(parseTradePurchase),
    select: groupStaffDeliverySections,
  })
}
