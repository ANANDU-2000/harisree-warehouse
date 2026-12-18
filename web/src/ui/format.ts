/** Display-only formatting. Money values come from the backend; never compute totals here. */
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 })

export const formatMoney = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : inr.format(Number(v))
export const formatQty = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === '' ? '—' : num.format(Number(v))
export const formatDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
export const formatDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'
