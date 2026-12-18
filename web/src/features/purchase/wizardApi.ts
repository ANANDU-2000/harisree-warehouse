/** API calls used by the purchase wizard (hexa_api_purchase.dart / hexa_api_contacts.dart / catalog). */
import { api, bizPath } from '@/api/client'
import type { Row } from './api'

const tp = (bid: string, p = '') => bizPath(bid, `/trade-purchases${p}`)
const qs = (o: Record<string, string | number | undefined | null>) => {
  const u = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v != null && v !== '') u.set(k, String(v))
  const s = u.toString()
  return s ? `?${s}` : ''
}

export const listSuppliers = (bid: string) => api<Row[]>(bizPath(bid, '/suppliers'))
export const listBrokers = (bid: string) => api<Row[]>(bizPath(bid, '/brokers'))
export const getSupplier = (bid: string, id: string) => api<Row>(bizPath(bid, `/suppliers/${id}`))
export const getBroker = (bid: string, id: string) => api<Row>(bizPath(bid, `/brokers/${id}`))
export const listCatalogItems = (bid: string) => api<Row[]>(bizPath(bid, `/catalog-items${qs({ per_page: 500 })}`))
export const getCatalogItem = (bid: string, id: string) => api<Row>(bizPath(bid, `/catalog-items/${id}`))

export interface SupplierCreateIn { name: string; phone?: string; location: string; gstNumber?: string; address?: string }
/** supplier_create_simple.dart → createSupplier */
export const createSupplier = (bid: string, b: SupplierCreateIn) =>
  api<Row>(bizPath(bid, '/suppliers'), {
    method: 'POST',
    body: {
      name: b.name, location: b.location,
      ...(b.phone ? { phone: b.phone } : {}), ...(b.gstNumber ? { gst_number: b.gstNumber } : {}), ...(b.address ? { address: b.address } : {}),
    },
  })
export interface BrokerCreateIn {
  name: string; phone?: string; location?: string; notes?: string; commissionType: 'percent' | 'flat'; commissionValue?: string
  defaultPaymentDays?: number; defaultDiscount?: string; defaultDeliveredRate?: string; defaultBilltyRate?: string; freightType?: 'included' | 'separate'
}
export const createBroker = (bid: string, b: BrokerCreateIn) =>
  api<Row>(bizPath(bid, '/brokers'), {
    method: 'POST',
    body: {
      name: b.name, commission_type: b.commissionType,
      ...(b.phone ? { phone: b.phone } : {}), ...(b.location ? { location: b.location } : {}), ...(b.notes ? { notes: b.notes } : {}),
      ...(b.commissionValue ? { commission_value: b.commissionValue } : {}),
      ...(b.defaultPaymentDays != null ? { default_payment_days: b.defaultPaymentDays } : {}),
      ...(b.defaultDiscount ? { default_discount: b.defaultDiscount } : {}),
      ...(b.defaultDeliveredRate ? { default_delivered_rate: b.defaultDeliveredRate } : {}),
      ...(b.defaultBilltyRate ? { default_billty_rate: b.defaultBilltyRate } : {}),
      ...(b.freightType ? { freight_type: b.freightType } : {}),
    },
  })

export const tradeLastSupplierAutofill = (bid: string, supplierId: string) =>
  api<Row>(bizPath(bid, `/reports/trade-last-supplier-autofill${qs({ supplier_id: supplierId })}`))
export const lastTradePurchaseDefaults = (bid: string, catalogItemId: string, supplierId?: string | null, brokerId?: string | null) =>
  api<Row>(tp(bid, `/last-defaults${qs({ catalog_item_id: catalogItemId, supplier_id: supplierId, broker_id: brokerId })}`))
export const nextTradeHumanId = (bid: string) => api<{ human_id: string }>(tp(bid, '/next-human-id'))
export const previewTradePurchaseLines = (bid: string, body: Row, signal?: AbortSignal) =>
  api<Row>(tp(bid, '/preview-lines'), { method: 'POST', body, signal })
export const validateTradePurchase = (bid: string, body: Row) => api<Row>(tp(bid, '/validate'), { method: 'POST', body })
export const createTradePurchase = (bid: string, body: Row) => api<Row>(tp(bid), { method: 'POST', body })
export const updateTradePurchase = (bid: string, id: string, body: Row) => api<Row>(tp(bid, `/${id}`), { method: 'PUT', body })
/** listTradePurchases(supplierId, limit 25) — recent catalog ids for the item picker. */
export const recentSupplierPurchases = (bid: string, supplierId: string) =>
  api<Row[]>(tp(bid, qs({ supplier_id: supplierId, limit: 25, include_lines: 'true' })))
