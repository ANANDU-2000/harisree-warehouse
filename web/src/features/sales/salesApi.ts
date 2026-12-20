/** Sales and billing API types. Totals always come from the server. */
export interface SaleLine { id: string; item_id: string | null; item_name: string; unit: string | null; qty: string; rate: string; tax_percent: string; line_total: string }
export interface SalePayment { id: string; amount: string; mode: string | null; paid_at: string }
export interface Sale {
  id: string; bill_number: string; sale_date: string; customer_name: string | null; status: 'active' | 'void'
  subtotal: string; discount: string; tax_total: string; total: string; paid_amount: string; balance: string
  payment_mode: string | null; notes: string | null; void_reason: string | null; created_at: string | null
  lines: SaleLine[]; payments: SalePayment[]
}
export const PAYMENT_MODES = [
  { value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' },
  { value: 'bank', label: 'Bank' }, { value: 'credit', label: 'Credit (pay later)' },
]
/** API errors carry detail.message; show it as written. */
export const saleErrorText = (e: unknown): string => {
  const d = (e as { detail?: unknown; body?: { detail?: unknown } } | null)
  const detail = (d?.body?.detail ?? d?.detail) as { message?: string } | string | undefined
  if (detail && typeof detail === 'object' && detail.message) return detail.message
  if (typeof detail === 'string') return detail
  return e instanceof Error ? e.message : 'Could not save the bill. Please try again.'
}
