/** Ported from redesign-v2 core/purchase/delivery_aging.dart. */
import { deliveryOf, statusOf, type DeliveryStatus, type TradePurchase } from './tradePurchase'

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const daysBetween = (from: Date, to: Date) => Math.round((dayStart(to).getTime() - dayStart(from).getTime()) / 86_400_000)

export const undeliveredDaysSincePurchase = (p: TradePurchase) => daysBetween(p.purchaseDate, new Date())
/** Server STALE_PENDING_DAYS. */
export const STALE_PENDING_DAYS = 30
export const isStalePending = (p: TradePurchase) => undeliveredDaysSincePurchase(p) > STALE_PENDING_DAYS

export type AgingBand = 'neutral' | 'warning' | 'strong' | 'critical'
export function agingBandFromDays(d: number): AgingBand {
  if (d <= 0) return 'neutral'
  if (d <= 2) return 'warning'
  if (d <= 6) return 'strong'
  return 'critical'
}
export const AGING_COLORS: Record<AgingBand, { bg: string; border: string; fg: string }> = {
  neutral: { bg: '#EFFDFA', border: '#5EEAD4', fg: '#0F766E' },
  warning: { bg: '#FFF7ED', border: '#FDBA74', fg: '#9A3412' },
  strong: { bg: '#FFEDD5', border: '#EA580C', fg: '#7C2D12' },
  critical: { bg: '#FEF2F2', border: '#EF4444', fg: '#7F1D1D' },
}
const AGING_STRIPE: Record<AgingBand, string | null> = { neutral: null, warning: '#F97316', strong: '#EA580C', critical: '#DC2626' }
export function agingChipLabel(waitDays: number, b: AgingBand): string {
  const age = waitDays <= 0 ? 'today' : `${waitDays}d`
  return { neutral: `Awaiting · ${age}`, warning: `Undelivered · ${age}`, strong: `Late · ${age}`, critical: `Very late · ${age}` }[b]
}
export function agingBandForPurchase(p: TradePurchase): AgingBand | null {
  if (p.isDelivered) return null
  const st = statusOf(p)
  if (st === 'deleted' || st === 'cancelled') return null
  return agingBandFromDays(undeliveredDaysSincePurchase(p))
}
const DELIVERY_STRIPE: Record<DeliveryStatus, string> = {
  pending: '#F97316', dispatched: '#2563EB', in_transit: '#2563EB', arrived: '#7C3AED', staff_verifying: '#7C3AED',
  staff_verified: '#0D9488', partial: '#0D9488', stock_committed: '#16A34A', cancelled: '#9CA3AF',
}
/** Left stripe: delivery status first, then undelivered aging. */
export function rowStripeColor(p: TradePurchase): string | null {
  const band = agingBandForPurchase(p)
  return DELIVERY_STRIPE[deliveryOf(p)] ?? (band ? AGING_STRIPE[band] : null)
}
