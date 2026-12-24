/** /sales/new: build a bill. Pick items, set qty and rate, customer and payment. The server works out every total and takes the stock out. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, Minus, Plus, Trash2 } from '@/ui/icons'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { Button, Card, Input, PageHeader, SearchField, Select, formatMoney, formatQty, toast } from '@/ui'
import { PAYMENT_MODES, saleErrorText, type Sale } from './salesApi'

interface StockRow { id: string; name: string; current_stock: string | number; in_hand?: string | number; unit: string | null }
interface Line { item_id: string; name: string; unit: string; stock: number; qty: string; rate: string }

export default function SaleNewPage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [term, setTerm] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [customer, setCustomer] = useState('')
  const [phone, setPhone] = useState('')
  const [discount, setDiscount] = useState('')
  const [paid, setPaid] = useState('')
  const [mode, setMode] = useState('cash')
  const idem = useRef(crypto.randomUUID())

  const found = useQuery({
    queryKey: ['sale-item-search', bid, term],
    enabled: !!bid && term.trim().length >= 2,
    queryFn: ({ signal }) => api<{ items: StockRow[] }>(bizPath(bid, '/stock/list'), { query: { q: term.trim(), per_page: 8 }, signal }),
  })
  const add = (r: StockRow) => {
    setTerm('')
    setLines((x) => (x.some((l) => l.item_id === r.id) ? x : [...x, { item_id: r.id, name: r.name, unit: r.unit ?? '', stock: Number(r.in_hand ?? r.current_stock), qty: '1', rate: '' }]))
  }
  const set = (i: number, patch: Partial<Line>) => setLines((x) => x.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const num = (v: string) => v.replace(/[^0-9.]/g, '')
  // Display-only estimate of the bill (the server's figures decide what is saved).
  const estimate = lines.reduce((a, l) => a + Number(l.qty || 0) * Number(l.rate || 0), 0)
  const ready = lines.length > 0 && lines.every((l) => Number(l.qty) > 0 && Number(l.rate) > 0 && Number(l.qty) <= l.stock)

  const save = useMutation({
    mutationFn: () =>
      api<Sale>(bizPath(bid, '/sales'), {
        method: 'POST',
        body: {
          lines: lines.map((l) => ({ item_id: l.item_id, qty: l.qty, rate: l.rate })),
          customer_name: customer.trim() || undefined, customer_phone: phone.trim() || undefined,
          discount: discount || '0', paid_amount: mode === 'credit' ? '0' : paid || '0', payment_mode: mode === 'credit' ? undefined : mode,
          idempotency_key: idem.current,
        },
      }),
    onSuccess: (s) => {
      void qc.invalidateQueries({ queryKey: ['sales', bid] })
      void qc.invalidateQueries({ queryKey: ['stock'] })
      void qc.invalidateQueries({ queryKey: ['agent-alerts', bid] })
      toast.success(`Bill ${s.bill_number} saved`)
      nav(`/sales/${s.id}`, { replace: true })
    },
    onError: (e) => toast.error(saleErrorText(e)),
  })

  return (
    <div data-testid="sale-new" className="mx-auto max-w-3xl space-y-3 pb-32 tablet:pb-0">
      <PageHeader title="New bill" subtitle="Stock goes down when you save" back={<Button variant="ghost" onClick={() => nav('/sales')} aria-label="Back" className="min-h-12"><ChevronLeft className="size-5" /></Button>} />
      <div className="relative">
        <SearchField label="Add item" value={term} onChange={setTerm} placeholder="Search an item to add" />
        {term.trim().length >= 2 && (
          <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-border bg-card shadow-lg" data-testid="sale-item-results">
            {found.isLoading && <li className="p-3 text-sm text-muted">Searching…</li>}
            {found.data?.items.length === 0 && <li className="p-3 text-sm text-muted">No item found</li>}
            {found.data?.items.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => add(r)} className="flex min-h-12 w-full items-center justify-between gap-2 px-3 text-left text-base hover:bg-surface2">
                  <span className="min-w-0 truncate">{r.name}</span>
                  <span className="shrink-0 text-sm text-muted">{formatQty(r.in_hand ?? r.current_stock)} {r.unit ?? ''}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {lines.length === 0 ? <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-[15px] text-muted">Search and add the items you are selling.</p> : (
        <div className="space-y-2">
          {lines.map((l, i) => (
            <Card key={l.item_id} className="space-y-2 p-3" data-testid="sale-line">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><p className="text-base font-semibold">{l.name}</p><p className="text-sm text-muted">In stock: {formatQty(l.stock)} {l.unit}</p></div>
                <button type="button" aria-label={`Remove ${l.name}`} onClick={() => setLines((x) => x.filter((_, j) => j !== i))} className="grid size-12 shrink-0 place-items-center rounded-full text-error"><Trash2 className="size-5" /></button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input label={`Qty (${l.unit || 'unit'})`} inputMode="decimal" value={l.qty} onChange={(e) => set(i, { qty: num(e.target.value) })} error={Number(l.qty) > l.stock ? 'More than in stock' : undefined} />
                <Input label="Rate ₹" inputMode="decimal" value={l.rate} onChange={(e) => set(i, { rate: num(e.target.value) })} />
              </div>
              <div className="flex gap-2">
                <button type="button" aria-label="One less" onClick={() => set(i, { qty: String(Math.max(0, Number(l.qty || 0) - 1)) })} className="grid min-h-12 flex-1 place-items-center rounded-lg border border-border"><Minus className="size-5" /></button>
                <button type="button" aria-label="One more" onClick={() => set(i, { qty: String(Number(l.qty || 0) + 1) })} className="grid min-h-12 flex-1 place-items-center rounded-lg border border-border"><Plus className="size-5" /></button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Card className="grid gap-3 p-3 tablet:grid-cols-2">
        <Input label="Customer name (optional)" value={customer} onChange={(e) => setCustomer(e.target.value)} />
        <Input label="Phone (optional)" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^0-9+]/g, ''))} />
        <div className="grid grid-cols-2 gap-3">
          <Input label="Discount ₹" inputMode="decimal" value={discount} onChange={(e) => setDiscount(num(e.target.value))} />
          <Select label="Payment" value={mode} onChange={(e) => setMode(e.target.value)} options={PAYMENT_MODES} />
        </div>
        {mode !== 'credit' && <Input label="Amount received ₹" inputMode="decimal" value={paid} onChange={(e) => setPaid(num(e.target.value))} hint="Leave empty if nothing is paid yet" />}
      </Card>

      <div className="fixed inset-x-0 bottom-[var(--nav-h,0px)] z-30 border-t border-border bg-card p-3 tablet:sticky tablet:bottom-0 tablet:rounded-xl tablet:border">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1"><p className="text-xs text-muted">About (before tax)</p><p className="text-lg font-bold" data-testid="sale-estimate">{formatMoney(estimate - Number(discount || 0))}</p></div>
          <Button onClick={() => save.mutate()} disabled={!ready || save.isPending} className="min-h-12 flex-1 tablet:max-w-48" data-testid="sale-save">{save.isPending ? 'Saving…' : 'Save bill'}</Button>
        </div>
      </div>
    </div>
  )
}
