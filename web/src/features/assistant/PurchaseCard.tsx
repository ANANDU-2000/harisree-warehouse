/** The assistant's editable purchase card. The server builds it (names matched, terms filled, total counted); every edit goes back to the server to be re-checked. Nothing is saved until the user taps Save. */
import { useQueryClient } from '@tanstack/react-query'
import { Plus } from '@/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { ApiError, api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Chip, Input, Select, formatMoney } from '@/ui'

export interface Candidate { id: string; name: string }
export interface Resolved { id: string | null; name: string; state: 'ok' | 'choose' | 'missing'; candidates: Candidate[] }
export interface CardLine {
  item: Resolved
  qty: number | null
  unit: string | null
  rate: number | null
  rate_basis_key: 'per_kg' | 'per_bag' | 'per_unit' | null
  rate_basis: string | null
  kg_per_bag: number | null
  tax_percent: number | null
  last_rate: { rate: number | null; unit: string | null; per_kg: number | null; date: string | null } | null
  issues: Issue[]
}
export interface Issue { line: number | null; field: string; message: string }
export interface Terms {
  broker_id: string | null
  broker_name?: string | null
  payment_days: number | null
  commission_mode: string | null
  commission_percent: number | null
  commission_money: number | null
  freight_amount: number | null
  freight_type: string | null
  discount: number | null
}
export interface Card {
  supplier: Resolved
  lines: CardLine[]
  purchase_date: string
  invoice_number: string | null
  gst_inclusive: boolean
  confirm_date: boolean
  terms: Terms
  request_id: string
  total: number | null
  issues: Issue[]
  ready: boolean
}

const UNITS = ['bag', 'kg', 'box', 'tin', 'piece']
const num = (v: string): number | null => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v))

/** The screen's state as the draft the server understands. A picked name keeps its id; an unpicked one is sent as the words. */
function draftOf(c: Card) {
  const terms: Partial<Terms> = { ...c.terms }
  delete terms.broker_name // display only
  return {
    supplier_id: c.supplier.id ?? undefined,
    supplier: c.supplier.id ? undefined : c.supplier.name,
    lines: c.lines.map((l) => ({
      catalog_item_id: l.item.id ?? undefined,
      item: l.item.id ? undefined : l.item.name,
      qty: l.qty,
      unit: l.unit,
      rate: l.rate,
      rate_basis: l.unit === 'bag' ? (l.rate_basis_key === 'per_kg' ? 'per kg' : 'per bag') : undefined,
    })),
    purchase_date: c.purchase_date,
    invoice_number: c.invoice_number ?? undefined,
    gst_inclusive: c.gst_inclusive,
    confirm_date: c.confirm_date,
    terms,
    request_id: c.request_id,
  }
}

const issuesFor = (c: Card, line: number | null, field: string) => c.issues.filter((i) => i.line === line && i.field === field).map((i) => i.message)

function Num({ label, value, onChange, problems = [], testid, step }: { label: string; value: number | null; onChange: (v: number | null) => void; problems?: string[]; testid?: string; step?: string }) {
  return (
    <Input
      label={label}
      inputMode="decimal"
      type="number"
      step={step ?? 'any'}
      min="0"
      value={value ?? ''}
      onChange={(e) => onChange(num(e.target.value))}
      data-testid={testid}
      error={problems[0]}
    />
  )
}

/** Close names for a supplier or item that was not an exact match: one tap picks it. */
function Picker({ what, value, onPick, onType, problems, testid }: { what: string; value: Resolved; onPick: (c: Candidate) => void; onType: (t: string) => void; problems: string[]; testid: string }) {
  return (
    <div className="grid gap-2" data-testid={testid}>
      <Input label={what} value={value.name} onChange={(e) => onType(e.target.value)} error={problems[0]} />
      {value.state !== 'ok' && value.candidates.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label={`Pick the ${what.toLowerCase()}`}>
          {value.candidates.map((c) => <Chip key={c.id} onClick={() => onPick(c)}>{c.name}</Chip>)}
        </div>
      )}
    </div>
  )
}

export function PurchaseCard({ bid, initial, onSaved, onDismiss }: { bid: string; initial: Card; onSaved: (note: string) => void; onDismiss: () => void }) {
  const qc = useQueryClient()
  const [card, setCard] = useState<Card>(initial)
  const [state, setState] = useState<'open' | 'checking' | 'saving' | 'saved'>('open')
  const [error, setError] = useState('')
  const [anyway, setAnyway] = useState(false)
  const [more, setMore] = useState(false)
  const seq = useRef(0)
  const saving = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  /** Apply an edit, then ask the server to re-check the whole card (debounced so typing does not flood it). */
  const edit = (next: Card, instant = false) => {
    setCard(next)
    setError('')
    setAnyway(false)
    const mine = ++seq.current
    window.clearTimeout(timer.current)
    const run = async () => {
      setState('checking')
      try {
        const fresh = await api<Card>(bizPath(bid, '/agent/purchase-card'), { method: 'POST', body: draftOf(next) })
        if (mine === seq.current) setCard(fresh)
      } catch (e) {
        if (mine === seq.current) setError(friendlyApiError(e))
      } finally {
        if (mine === seq.current) setState('open')
      }
    }
    if (instant) void run()
    else timer.current = window.setTimeout(() => void run(), 600)
  }

  const setLine = (i: number, patch: Partial<CardLine>, instant = false) =>
    edit({ ...card, lines: card.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }, instant)
  const setTerms = (patch: Partial<Terms>) => edit({ ...card, terms: { ...card.terms, ...patch } })

  const save = async (allowDuplicate: boolean) => {
    if (saving.current) return // a second tap before the first save answers must not make a second purchase
    saving.current = true
    window.clearTimeout(timer.current)
    seq.current++
    setState('saving')
    setError('')
    try {
      const out = await api<{ note?: string }>(bizPath(bid, '/agent/purchase-card/save'), { method: 'POST', body: { ...draftOf(card), allow_duplicate: allowDuplicate } })
      setState('saved')
      void qc.invalidateQueries()
      onSaved(out?.note ?? 'Saved.')
    } catch (e) {
      setState('open')
      const d = e instanceof ApiError && e.detail && typeof e.detail === 'object' ? (e.detail as { code?: string; card?: Card }) : null
      if (d?.card) setCard(d.card)
      if (d?.code === 'duplicate_purchase') setAnyway(true)
      setError(friendlyApiError(e))
      saving.current = false
    }
  }

  if (state === 'saved') return <div data-testid="purchase-card" className="rounded-xl bg-surface2 p-4"><p className="font-semibold text-success">Saved</p></div>

  const busy = state === 'saving'
  const general = card.issues.filter((i) => i.line === null && i.field !== 'supplier')

  return (
    <div data-testid="purchase-card" className="grid gap-4 rounded-xl border border-border bg-card p-4">
      <p className="text-[15px] font-semibold text-text">Purchase: check, edit, then confirm</p>

      <div className="grid items-start gap-4 lg:grid-cols-2">
      <Picker
        what="Supplier"
        value={card.supplier}
        problems={issuesFor(card, null, 'supplier')}
        testid="card-supplier"
        onType={(t) => edit({ ...card, supplier: { id: null, name: t, state: 'missing', candidates: [] } })}
        onPick={(c) => edit({ ...card, supplier: { id: c.id, name: c.name, state: 'ok', candidates: [] } }, true)}
      />

      <div className="grid gap-2" data-testid="card-date">
        <Input label="Date" type="date" value={card.purchase_date} onChange={(e) => edit({ ...card, purchase_date: e.target.value, confirm_date: false })} error={issuesFor(card, null, 'date')[0]} />
        {issuesFor(card, null, 'date').length > 0 && <Button variant="secondary" onClick={() => edit({ ...card, confirm_date: true }, true)} className="min-h-12">Date is correct</Button>}
      </div>
      </div>

      {card.lines.map((l, i) => (
        <div key={i} role="group" aria-label={`Item ${i + 1}`} className="grid gap-3 border-t border-border pt-4" data-testid={`card-line-${i}`}>
          <p className="text-[13px] font-semibold text-muted">Item {i + 1}</p>
          <div className="grid items-start gap-3 lg:grid-cols-[2fr_1fr_1fr]">
          <Picker
            what="Item"
            value={l.item}
            problems={issuesFor(card, i, 'item')}
            testid={`card-item-${i}`}
            onType={(t) => setLine(i, { item: { id: null, name: t, state: 'missing', candidates: [] } })}
            onPick={(c) => setLine(i, { item: { id: c.id, name: c.name, state: 'ok', candidates: [] } }, true)}
          />
          <div className="grid grid-cols-2 gap-3">
            <Num label="Quantity" value={l.qty} onChange={(v) => setLine(i, { qty: v })} problems={issuesFor(card, i, 'qty')} testid={`card-qty-${i}`} />
            <Select
              label="Unit"
              value={l.unit ?? ''}
              onChange={(e) => setLine(i, { unit: e.target.value || null }, true)}
              data-testid={`card-unit-${i}`}
              error={issuesFor(card, i, 'unit')[0]}
              placeholder="Choose"
              options={UNITS.map((u) => ({ value: u, label: u }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Num label="Rate (₹)" value={l.rate} onChange={(v) => setLine(i, { rate: v })} problems={issuesFor(card, i, 'rate')} testid={`card-rate-${i}`} />
            {l.unit === 'bag' && (
              <Select
                label="Rate is"
                value={l.rate_basis_key === 'per_kg' ? 'per_kg' : 'per_bag'}
                onChange={(e) => setLine(i, { rate_basis_key: e.target.value as 'per_kg' | 'per_bag' }, true)}
                data-testid={`card-basis-${i}`}
                error={issuesFor(card, i, 'rate_basis')[0]}
                options={[{ value: 'per_bag', label: 'per bag' }, { value: 'per_kg', label: 'per kg' }]}
              />
            )}
          </div>
          </div>
          {l.unit !== 'bag' && issuesFor(card, i, 'rate_basis').map((p) => <p key={p} role="alert" className="text-sm font-medium text-error">{p}</p>)}
          {issuesFor(card, i, 'kg_per_bag').map((p) => <p key={p} role="alert" className="text-sm font-medium text-error">{p}</p>)}
          {l.last_rate?.rate != null && (
            <p className="text-sm text-muted" data-testid={`card-last-rate-${i}`}>
              Last time: {formatMoney(l.last_rate.rate)}{l.last_rate.unit ? ` per ${l.last_rate.unit}` : ''}{l.last_rate.date ? ` on ${l.last_rate.date}` : ''}
            </p>
          )}
          {l.kg_per_bag ? <p className="text-sm text-muted">{l.kg_per_bag} kg per bag{l.tax_percent != null ? ` · GST ${l.tax_percent}%` : ''}</p> : null}
          {card.lines.length > 1 && (
            <button type="button" onClick={() => edit({ ...card, lines: card.lines.filter((_, j) => j !== i) }, true)} className="min-h-11 text-left text-sm font-semibold text-error">Remove item</button>
          )}
        </div>
      ))}
      <Button variant="secondary" icon={<Plus className="size-5" aria-hidden />} onClick={() => edit({ ...card, lines: [...card.lines, { item: { id: null, name: '', state: 'missing', candidates: [] }, qty: null, unit: null, rate: null, rate_basis_key: null, rate_basis: null, kg_per_bag: null, tax_percent: null, last_rate: null, issues: [] }] })} className="min-h-12">Add another item</Button>

      <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} className="min-h-12 text-left font-semibold text-link" data-testid="card-more">
        {more ? 'Hide' : 'Show'} invoice and terms{card.terms.payment_days != null || card.terms.broker_name ? ` (${[card.terms.payment_days != null ? `${card.terms.payment_days} days` : '', card.terms.broker_name ?? ''].filter(Boolean).join(', ')})` : ''}
      </button>
      {more && (
        <div className="grid gap-3" data-testid="card-terms">
          <Input label="Invoice number" value={card.invoice_number ?? ''} onChange={(e) => edit({ ...card, invoice_number: e.target.value || null })} />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Num label="Payment days" value={card.terms.payment_days} onChange={(v) => setTerms({ payment_days: v })} step="1" testid="card-payment-days" />
            <Num label="Discount (₹)" value={card.terms.discount} onChange={(v) => setTerms({ discount: v })} />
            <Num label="Commission %" value={card.terms.commission_percent} onChange={(v) => setTerms({ commission_percent: v, commission_mode: v == null ? card.terms.commission_mode : 'percent' })} />
            <Num label="Freight (₹)" value={card.terms.freight_amount} onChange={(v) => setTerms({ freight_amount: v })} />
          </div>
          <label className="flex min-h-12 items-center gap-3 text-base text-text">
            <input type="checkbox" checked={card.gst_inclusive} onChange={(e) => edit({ ...card, gst_inclusive: e.target.checked }, true)} className="size-5 accent-primary" />
            Rates already include GST
          </label>
          {card.terms.broker_name && <p className="text-sm text-muted">Broker: {card.terms.broker_name}</p>}
        </div>
      )}

      {general.map((i) => <p key={i.message} role="alert" className="text-sm font-semibold text-error">{i.message}</p>)}
      {error && <p role="alert" className="text-sm font-semibold text-error" data-testid="card-error">{error}</p>}

      <div className="grid gap-1 border-t border-border pt-4">
        <p className="text-lg font-bold text-text" data-testid="card-total" aria-live="polite">
          {card.total != null ? `Total ${formatMoney(card.total)}` : 'Total will show when the card is complete'}
          {state === 'checking' && <span className="pl-2 text-sm font-normal text-muted">checking…</span>}
        </p>
        <p className="text-sm text-muted">Saving records the purchase. Stock is added only after the delivery is verified.</p>
      </div>

      <div className="flex flex-wrap gap-2 lg:justify-end lg:[&>button]:min-w-48 lg:[&>button]:flex-none">
        <Button variant="secondary" onClick={onDismiss} disabled={busy} className="min-h-12 flex-1">Cancel</Button>
        {anyway && <Button variant="secondary" onClick={() => void save(true)} disabled={busy} className="min-h-12 flex-1">Save anyway</Button>}
        <Button onClick={() => void save(false)} disabled={busy || state === 'checking' || !card.ready} data-testid="card-save" className="min-h-12 flex-1">
          {busy ? 'Saving…' : 'Confirm and Save'}
        </Button>
      </div>
    </div>
  )
}
