/** Port of stock_quick_purchase_sheet.dart (POST /stock/{id}/quick-purchase) + staff_purchase_logs_page.dart. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { useBrokers, useSuppliers } from '@/features/contacts/contactsApi'
import { Button, Card, EmptyState, ErrorState, formatDateTime, Input, PageHeader, Select, Sheet, SkeletonList, toast } from '@/ui'
import { useNavigate } from 'react-router'
import { useIsStaff } from '@/auth/session'
import { create } from 'zustand'
import { formatStockQtyForUnit, formatStockQtyNumber, inHandQty } from './stockList'

type Obj = Record<string, unknown>
const s = (v: unknown) => (v == null ? '' : String(v))
export const useQuickPurchase = create<{ item: Obj | null; open: (i: Obj) => void; close: () => void }>((set) => ({ item: null, open: (item) => set({ item }), close: () => set({ item: null }) }))

export function validatePurchaseQty(text: string): { qty: number | null; error: string | null } {
  const t = text.trim().replace(/,/g, '')
  if (!t) return { qty: null, error: 'Enter a quantity' }
  const v = Number(t)
  return !Number.isFinite(v) || v <= 0 ? { qty: null, error: 'Enter a valid purchase quantity' } : { qty: v, error: null }
}

function Body({ item, onClose }: { item: Obj; onClose: () => void }) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const suppliers = useSuppliers(); const brokers = useBrokers()
  const [qty, setQty] = useState(''); const [supplier, setSupplier] = useState(''); const [broker, setBroker] = useState(''); const [notes, setNotes] = useState('')
  const [err, setErr] = useState<{ qty?: string; supplier?: string }>({}); const [saving, setSaving] = useState(false)
  const key = useRef(`quick-purchase:${s(item.id)}:${Date.now()}`)
  const unit = s(item.stock_unit ?? item.unit) || 'piece'
  const cur = inHandQty(item)
  const v = validatePurchaseQty(qty)
  const save = async () => {
    if (saving) return
    const e: typeof err = {}
    if (v.error) e.qty = v.error
    if (!supplier) e.supplier = 'Select a supplier'
    setErr(e)
    if (e.qty || e.supplier) return
    setSaving(true)
    try {
      await api(bizPath(bid, `/stock/${s(item.id)}/quick-purchase`), { method: 'POST', body: { qty: v.qty, supplier_id: supplier, ...(broker ? { broker_id: broker } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}), idempotency_key: key.current } })
      toast.success('Purchase quantity added')
      void qc.invalidateQueries({ queryKey: ['stock', bid] }); void qc.invalidateQueries({ queryKey: ['purchases', bid] }); void qc.invalidateQueries({ queryKey: ['catalog', bid] })
      onClose()
    } catch (x) { toast.error(friendlyApiError(x)) } finally { setSaving(false) }
  }
  return (
    <form className="flex flex-col gap-3" data-testid="quick-purchase-sheet" onSubmit={(ev) => { ev.preventDefault(); void save() }}>
      <div><p className="text-xl font-extrabold">{s(item.name) || 'Item'}</p><p className="font-bold text-body">{`Stock now · ${formatStockQtyForUnit(unit, cur)} ${unit.toUpperCase()}`}</p></div>
      <Input label="Purchase quantity" value={qty} inputMode="decimal" placeholder="e.g. 100" error={err.qty} onChange={(e) => { setQty(e.target.value.replace(/[^\d.,]/g, '')); setErr((x) => ({ ...x, qty: undefined })) }} />
      {v.qty != null && <p className="font-semibold text-body" data-testid="updated-stock">{`After adding · ${formatStockQtyForUnit(unit, cur + v.qty)} ${unit.toUpperCase()}`}</p>}
      <Select label="Supplier" placeholder={suppliers.isLoading ? 'Loading suppliers…' : 'Search supplier…'} value={supplier} error={err.supplier} onChange={(e) => { setSupplier(e.target.value); setErr((x) => ({ ...x, supplier: undefined })) }} options={(suppliers.data ?? []).map((x) => ({ value: s(x.id), label: s(x.name) }))} />
      <Select label="Broker (optional)" placeholder={brokers.isLoading ? 'Loading brokers…' : 'Search broker…'} value={broker} onChange={(e) => setBroker(e.target.value)} options={(brokers.data ?? []).map((x) => ({ value: s(x.id), label: s(x.name) }))} />
      <Input label="Optional notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="flex gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" block loading={saving}>Add purchase</Button></div>
    </form>
  )
}
export function QuickPurchaseHost() {
  const { item, close } = useQuickPurchase()
  return <Sheet open={!!item} onClose={close} title="Add purchase quantity" size="full">{item && <Body key={s(item.id)} item={item} onClose={close} />}</Sheet>
}

export function StaffPurchaseLogsPage() {
  const bid = useBusinessId(); const nav = useNavigate(); const staff = useIsStaff()
  const q = useQuery({ queryKey: ['stock', bid, 'staff-purchases'], enabled: !!bid, queryFn: ({ signal }) => api<Obj[]>(bizPath(bid, '/stock/staff-purchases'), { signal, query: { limit: 100 } }) })
  const rows = q.data ?? []
  return (
    <div data-testid="staff-purchases-page">
      <PageHeader title="Staff cash purchases" />
      {q.isLoading ? <SkeletonList rows={6} /> : q.isError ? <ErrorState message="Could not load staff cash purchases" onRetry={() => void q.refetch()} />
        : rows.length === 0 ? <EmptyState title="No staff cash purchases yet" message="Quick buys logged from the stock list will show up here." action={<Button onClick={() => nav(staff ? '/staff/stock' : '/stock')}>{staff ? 'Open stock' : 'Go to stock'}</Button>} />
        : <ul className="space-y-2">{rows.map((r, i) => (
          <li key={s(r.id) || i} data-testid="staff-purchase-row"><Card className="p-3.5"><span className="block font-extrabold">{s(r.item_name) || 'Item'}</span>
            <span className="block text-body">{formatStockQtyNumber(Number(r.qty) || 0)} {s(r.unit).toUpperCase()}{r.amount != null ? ` · Rs. ${Math.round(Number(r.amount))}` : ''}</span>
            <span className="block text-body">{s(r.supplier_name) || 'No supplier'} · {s(r.created_by_name) || 'Staff'}{r.created_at ? ` · ${formatDateTime(s(r.created_at))}` : ''}</span></Card></li>))}</ul>}
    </div>
  )
}
