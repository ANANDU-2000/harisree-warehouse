/**
 * Ported from redesign-v2 core/models/trade_purchase_models.dart.
 * Parses API rows; money stays as the backend sent it (numbers only for display and sorting).
 */
export type PurchaseStatus =
  | 'draft' | 'saved' | 'confirmed' | 'partially_paid' | 'paid' | 'overdue' | 'due_soon' | 'cancelled' | 'deleted' | 'unknown'
export type DeliveryStatus =
  | 'pending' | 'dispatched' | 'in_transit' | 'arrived' | 'staff_verifying' | 'staff_verified' | 'stock_committed' | 'partial' | 'cancelled'

const PURCHASE_STATUSES: PurchaseStatus[] = ['draft', 'saved', 'confirmed', 'partially_paid', 'paid', 'overdue', 'due_soon', 'cancelled', 'deleted']
const DELIVERY_STATUSES: DeliveryStatus[] = ['pending', 'dispatched', 'in_transit', 'arrived', 'staff_verifying', 'staff_verified', 'stock_committed', 'partial', 'cancelled']

export function parsePurchaseStatus(raw: unknown): PurchaseStatus {
  const s = String(raw ?? '').toLowerCase().trim()
  return (PURCHASE_STATUSES as string[]).includes(s) ? (s as PurchaseStatus) : 'unknown'
}
export function parseDeliveryStatus(raw: unknown): DeliveryStatus {
  const s = String(raw ?? '').toLowerCase().trim()
  return (DELIVERY_STATUSES as string[]).includes(s) ? (s as DeliveryStatus) : 'pending'
}

export const PURCHASE_STATUS_LABEL: Record<PurchaseStatus, string> = {
  draft: 'Draft', saved: 'Saved', confirmed: 'Pending', partially_paid: 'Partial', paid: 'Paid', overdue: 'Overdue',
  due_soon: 'Due soon', cancelled: 'Cancelled', deleted: 'Deleted', unknown: '—',
}
export const PURCHASE_STATUS_COLOR: Record<PurchaseStatus, string> = {
  paid: '#159A8A', overdue: '#E53935', due_soon: '#F59E0B', partially_paid: '#F59E0B', draft: '#64748B', saved: '#64748B',
  confirmed: '#16A34A', cancelled: '#E53935', deleted: '#64748B', unknown: '#64748B',
}
export const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = {
  pending: 'Pending delivery', dispatched: 'Dispatched', in_transit: 'In transit', arrived: 'Arrived — verify',
  staff_verifying: 'Being verified', staff_verified: 'Checked, add to stock', stock_committed: 'Stock added',
  partial: 'Partial delivery', cancelled: 'Cancelled',
}
export const DELIVERY_STATUS_COLOR: Record<DeliveryStatus, string> = {
  pending: '#94A3B8', dispatched: '#3B82F6', in_transit: '#3B82F6', arrived: '#F59E0B', staff_verifying: '#F59E0B',
  staff_verified: '#8B5CF6', stock_committed: '#10B981', partial: '#EA580C', cancelled: '#E53935',
}
export const deliveryNeedsStaffAction = (d: DeliveryStatus) => d === 'arrived' || d === 'staff_verifying'
export const deliveryReadyForOwnerCommit = (d: DeliveryStatus) => d === 'staff_verified' || d === 'partial'

const num = (v: unknown): number => {
  if (v === null || v === undefined || v === '') return 0
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v))
/** Dart DateTime.tryParse on a 'YYYY-MM-DD' string gives local midnight; do the same. */
export function parseDate(v: unknown): Date | null {
  if (v === null || v === undefined || v === '') return null
  const s = String(v)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

export interface TradePurchaseLine {
  id: string
  itemName: string
  qty: number
  unit: string
  landingCost: number
  purchaseRate: number | null
  sellingRate: number | null
  freightType: string | null
  freightValue: number | null
  deliveredRate: number | null
  billtyRate: number | null
  totalWeight: number | null
  lineTotal: number | null
  lineLandingGross: number | null
  profit: number | null
  sellingCost: number | null
  discount: number | null
  taxPercent: number | null
  catalogItemId: string | null
  receivedQty: number | null
  qtyInStockUnit: number | null
  hsnCode: string | null
  itemCode: string | null
  paymentDays: number | null
  description: string | null
  defaultUnit: string | null
  defaultKgPerBag: number | null
  defaultPurchaseUnit: string | null
  kgPerUnit: number | null
  landingCostPerKg: number | null
  boxMode: string | null
  itemsPerBox: number | null
  weightPerItem: number | null
  kgPerBox: number | null
  weightPerTin: number | null
  rateContext: Record<string, unknown> | null
}

type J = Record<string, unknown>
export function parseTradePurchaseLine(j: J): TradePurchaseLine {
  const pd = numOrNull(j.payment_days)
  return {
    id: str(j.id) ?? '',
    itemName: str(j.item_name) ?? '',
    qty: num(j.qty),
    unit: str(j.unit) ?? '',
    landingCost: num(j.landing_cost ?? j.purchase_rate),
    purchaseRate: numOrNull(j.purchase_rate ?? j.landing_cost),
    sellingRate: numOrNull(j.selling_rate ?? j.selling_cost),
    freightType: str(j.freight_type),
    freightValue: numOrNull(j.freight_value ?? j.freight_amount),
    deliveredRate: numOrNull(j.delivered_rate),
    billtyRate: numOrNull(j.billty_rate),
    totalWeight: numOrNull(j.total_weight),
    lineTotal: numOrNull(j.line_total),
    lineLandingGross: numOrNull(j.line_landing_gross),
    profit: numOrNull(j.profit),
    sellingCost: numOrNull(j.selling_cost ?? j.selling_rate),
    discount: numOrNull(j.discount),
    taxPercent: numOrNull(j.tax_percent),
    catalogItemId: str(j.catalog_item_id),
    receivedQty: numOrNull(j.received_qty),
    qtyInStockUnit: numOrNull(j.qty_in_stock_unit),
    hsnCode: str(j.hsn_code),
    itemCode: str(j.item_code),
    paymentDays: pd === null ? null : Math.trunc(pd),
    description: str(j.description),
    defaultUnit: str(j.default_unit),
    defaultKgPerBag: numOrNull(j.default_kg_per_bag),
    defaultPurchaseUnit: str(j.default_purchase_unit),
    kgPerUnit: numOrNull(j.kg_per_unit ?? j.weight_per_unit),
    landingCostPerKg: numOrNull(j.landing_cost_per_kg),
    boxMode: str(j.box_mode),
    itemsPerBox: numOrNull(j.items_per_box),
    weightPerItem: numOrNull(j.weight_per_item),
    kgPerBox: numOrNull(j.kg_per_box),
    weightPerTin: numOrNull(j.weight_per_tin),
    rateContext: j.rate_context && typeof j.rate_context === 'object' ? (j.rate_context as Record<string, unknown>) : null,
  }
}

const COMMISSION_MODES = ['flat_invoice', 'flat_kg', 'flat_bag', 'flat_box', 'flat_tin']
const normCommissionMode = (raw: unknown) => {
  const m = String(raw ?? 'percent').trim().toLowerCase()
  return COMMISSION_MODES.includes(m) ? m : 'percent'
}

export interface TradePurchase {
  id: string
  humanId: string
  invoiceNumber: string | null
  purchaseDate: Date
  supplierId: string | null
  brokerId: string | null
  paymentDays: number | null
  dueDate: Date | null
  paidAmount: number
  paidAt: Date | null
  totalAmount: number
  storedStatus: string
  derivedStatus: string
  remaining: number
  itemsCount: number
  supplierName: string | null
  brokerName: string | null
  supplierGst: string | null
  supplierAddress: string | null
  supplierPhone: string | null
  brokerPhone: string | null
  brokerLocation: string | null
  brokerImageUrl: string | null
  discount: number | null
  commissionMode: string
  commissionPercent: number | null
  commissionMoney: number | null
  deliveredRate: number | null
  billtyRate: number | null
  freightAmount: number | null
  freightType: string | null
  lines: TradePurchaseLine[]
  createdAt: Date | null
  updatedAt: Date | null
  totalLandingSubtotal: number | null
  totalSellingSubtotal: number | null
  totalLineProfit: number | null
  hasMissingDetails: boolean
  isDelivered: boolean
  deliveryStatus: string | null
  deliveredAt: Date | null
  deliveryNotes: string | null
  dispatchedAt: Date | null
  arrivedAt: Date | null
  staffVerifiedAt: Date | null
  staffVerifiedByName: string | null
  stockCommittedAt: Date | null
  staffVerifiedQty: number | null
  deliveredQtyCommitted: number | null
  dispatchNote: string | null
  truckNumber: string | null
  driverContact: string | null
  stockUpdatesCount: number
}

export function parseTradePurchase(j: J): TradePurchase {
  const lines = Array.isArray(j.lines) ? (j.lines as unknown[]).filter((e): e is J => !!e && typeof e === 'object').map(parseTradePurchaseLine) : []
  const cm = normCommissionMode(j.commission_mode)
  const pd = numOrNull(j.payment_days)
  const ic = numOrNull(j.items_count)
  return {
    id: str(j.id) ?? '',
    humanId: str(j.human_id) ?? str(j.humanId) ?? '',
    invoiceNumber: str(j.invoice_number),
    purchaseDate: parseDate(j.purchase_date) ?? parseDate(j.purchaseDate) ?? new Date(),
    supplierId: str(j.supplier_id),
    brokerId: str(j.broker_id),
    paymentDays: pd === null ? null : Math.trunc(pd),
    dueDate: parseDate(j.due_date),
    paidAmount: num(j.paid_amount),
    paidAt: parseDate(j.paid_at),
    totalAmount: num(j.total_amount),
    totalLandingSubtotal: numOrNull(j.total_landing_subtotal),
    totalSellingSubtotal: numOrNull(j.total_selling_subtotal),
    totalLineProfit: numOrNull(j.total_line_profit),
    storedStatus: str(j.status) ?? 'confirmed',
    derivedStatus: str(j.derived_status) ?? str(j.status) ?? 'confirmed',
    remaining: numOrNull(j.remaining) ?? num(j.total_amount) - num(j.paid_amount),
    itemsCount: ic === null ? lines.length : Math.trunc(ic),
    supplierName: str(j.supplier_name) ?? str(j.supplierName),
    brokerName: str(j.broker_name) ?? str(j.brokerName),
    supplierGst: str(j.supplier_gst),
    supplierAddress: str(j.supplier_address),
    supplierPhone: str(j.supplier_phone),
    brokerPhone: str(j.broker_phone),
    brokerLocation: str(j.broker_location),
    brokerImageUrl: str(j.broker_image_url),
    discount: numOrNull(j.discount),
    commissionMode: cm,
    commissionPercent: cm === 'percent' ? numOrNull(j.commission_percent) : null,
    commissionMoney: cm !== 'percent' ? numOrNull(j.commission_money) : null,
    deliveredRate: numOrNull(j.delivered_rate),
    billtyRate: numOrNull(j.billty_rate),
    freightAmount: numOrNull(j.freight_amount ?? j.freight_value),
    freightType: str(j.freight_type),
    lines,
    createdAt: parseDate(j.created_at),
    updatedAt: parseDate(j.updated_at),
    hasMissingDetails: j.has_missing_details === true || String(j.has_missing_details).toLowerCase() === 'true',
    isDelivered: j.is_delivered === true,
    deliveryStatus: str(j.delivery_status) ?? (j.is_delivered === true ? 'arrived' : 'pending'),
    deliveredAt: parseDate(j.delivered_at),
    deliveryNotes: str(j.delivery_notes),
    dispatchedAt: parseDate(j.dispatched_at),
    arrivedAt: parseDate(j.arrived_at),
    staffVerifiedAt: parseDate(j.staff_verified_at),
    staffVerifiedByName: str(j.staff_verified_by_name),
    stockCommittedAt: parseDate(j.stock_committed_at),
    staffVerifiedQty: numOrNull(j.staff_verified_qty),
    deliveredQtyCommitted: numOrNull(j.delivered_qty_committed),
    dispatchNote: str(j.dispatch_note),
    truckNumber: str(j.truck_number),
    driverContact: str(j.driver_contact),
    stockUpdatesCount: Array.isArray(j.stock_updates) ? j.stock_updates.length : 0,
  }
}

export const statusOf = (p: TradePurchase) => parsePurchaseStatus(p.derivedStatus)
export const deliveryOf = (p: TradePurchase) => parseDeliveryStatus(p.deliveryStatus)
export const isDeliveryCommitted = (p: TradePurchase) => deliveryOf(p) === 'stock_committed'
export function itemsSummary(p: TradePurchase): string {
  if (!p.lines.length) return ''
  const names = p.lines.slice(0, 3).map((e) => e.itemName).join(', ')
  return p.lines.length > 3 ? `${names}…` : names
}

/** Instant UI while mark-paid round-trips (withOptimisticMarkedPaid). */
export const withOptimisticMarkedPaid = (p: TradePurchase): TradePurchase => ({
  ...p,
  paidAmount: p.totalAmount,
  paidAt: p.paidAt ?? new Date(),
  derivedStatus: 'paid',
  remaining: 0,
})
