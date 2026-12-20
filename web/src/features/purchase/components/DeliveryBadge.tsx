/** Port of widgets/purchase_delivery_badge.dart */
import { Ban, CircleCheck, ClipboardCheck, Clock, MapPin, Package, Split, Truck, BadgeCheck, type LucideIcon } from 'lucide-react'
import { DELIVERY_STATUS_COLOR, DELIVERY_STATUS_LABEL, type DeliveryStatus } from '../domain/tradePurchase'

export const DELIVERY_ICON: Record<DeliveryStatus, LucideIcon> = {
  pending: Clock, dispatched: Truck, in_transit: MapPin, arrived: Package, staff_verifying: ClipboardCheck,
  staff_verified: BadgeCheck, stock_committed: CircleCheck, partial: Split, cancelled: Ban,
}

export function DeliveryBadge({ status, compact = false }: { status: DeliveryStatus; compact?: boolean }) {
  const c = DELIVERY_STATUS_COLOR[status]
  const Icon = DELIVERY_ICON[status]
  return (
    <span
      className={`inline-flex items-center rounded-md border font-extrabold leading-tight ${compact ? 'gap-1 px-[7px] py-0.5 text-xs' : 'gap-[5px] px-[9px] py-1.5'}`}
      style={{ color: c, background: `${c}1f`, borderColor: `${c}59` }}
    >
      <Icon className={compact ? 'size-3' : 'size-3.5'} aria-hidden />
      {DELIVERY_STATUS_LABEL[status]}
    </span>
  )
}
