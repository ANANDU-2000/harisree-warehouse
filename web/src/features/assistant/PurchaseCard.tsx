/** The assistant's purchase form: one short line per detail, so a whole bill fits a phone screen. Tap a line to change it.
 * The server builds it (names matched, terms filled, total counted) and re-checks every edit. Nothing is saved until Save, or a spoken yes in a live talk. */
import { useQueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Chip, Input, Select, confirm, formatDate, formatMoney, formatQty, toast } from '@/ui'
import { Pencil, Plus } from '@/ui/icons'
import { LastTime } from '@/features/learning/LastTime'
import { useItemMemory } from '@/features/learning/learning'
import { useWord } from '@/features/advisor/talkWords'
import { COMMISSION_KINDS, commissionOf, commissionText, commissionValue, draftOf, offerText, type Candidate, type Card, type CardLine, type Draft, type PriceFrom, type Resolved, type Terms } from './purchaseDraft'

export type { Card } from './purchaseDraft'

const UNITS = ['bag', 'kg', 'box', 'tin', 'piece']
const PLURAL: Record<string, string> = { bag: 'bags', box: 'boxes', tin: 'tins', piece: 'pieces' }
const num = (v: string): number | null => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v))
const issuesFor = (c: Card, line: number | null, ...fields: string[]) => c.issues.filter((i) => i.line === line && fields.includes(i.field)).map((i) => i.message)
const perWord = (l: CardLine, basis: CardLine['rate_basis_key']) => (basis === 'per_kg' ? 'kg' : (l.unit ?? ''))
/** Paise only when there are any, so a large total stays on one line. */
const rs = (v: number) => formatMoney(v).replace(/\.00$/, '')
const shortDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
const priced = (v: number, per: string) => `${rs(v)}${per ? ` a ${per}` : ''}`
const BASIS = [{ value: 'per_bag', label: 'per bag' }, { value: 'per_kg', label: 'per kg' }]
const EMPTY_LINE: CardLine = { item: { id: null, name: '', state: 'missing', candidates: [] }, qty: null, unit: null, rate: null, rate_basis_key: null, rate_basis: null, kg_per_bag: null, tax_percent: null, last_rate: null, selling_rate: null, selling_basis_key: null, selling_note: null, hint: null, issues: [] }

/** Known what it was sold at last, and nothing said about it yet. */
const sellAsk = (l: CardLine) => l.selling_rate == null && !l.no_selling_rate && !!l.hint?.sell && l.item.state === 'ok'

function Num({ label, value, onChange, testid, step }: { label: string; value: number | null; onChange: (v: number | null) => void; testid?: string; step?: string }) {
  return <Input label={label} inputMode="decimal" type="number" step={step ?? 'any'} min="0" value={value ?? ''} onChange={(e) => onChange(num(e.target.value))} data-testid={testid} />
}

/** The last purchase of a line's item: one line that opens. */
function LineMemory({ bid, itemId, supplierId, brokerId }: { bid: string; itemId: string; supplierId: string | null; brokerId: string | null }) {
  const m = useItemMemory(bid, itemId, supplierId, brokerId).data
  return m?.last ? <LastTime key={itemId} memory={m} supplierId={supplierId} folded /> : null
}

/** `live`: the form of a live talk. The voice changes `card`; edits by hand go to `onEdit` so both share one draft. */
export interface LiveForm { card: Card; needsTap: string; onEdit: (d: Draft) => Promise<void>; /** The New purchase page itself shows the details: only open questions and warnings are drawn here. */ page?: boolean; /** go on with it on the New purchase page */ onFull?: () => void; /** a name that is not in the lists: make it, while this purchase waits */ onMakeNew?: (what: 'supplier' | 'broker' | 'item', name: string) => Promise<void> }

export function PurchaseCard({ bid, initial, onSaved, onDismiss, live, cancel = 'Cancel', save: saveWith }: { cancel?: string; bid: string; initial: Card; onSaved: (note: string) => void; onDismiss: () => void; live?: LiveForm; /** a request that waits for approval is saved through its own address */ save?: (draft: Draft, allowDuplicate: boolean) => Promise<string> }) {
  const qc = useQueryClient()
  const [card, setCard] = useState<Card>(initial)
  const [state, setState] = useState<'open' | 'checking' | 'saving' | 'saved'>('open')
  const [error, setError] = useState('')
  const [anyway, setAnyway] = useState(false)
  const [more, setMore] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  // Only a purchase in a live talk changes language with the talk.
  const word = useWord()
  const w = live ? word : (x: string) => x
  const seq = useRef(0)
  const saving = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  // The voice changed the form: show it, unless a field is being typed right now (that edit is sent and wins).
  const spoken = live?.card
  const [seen, setSeen] = useState(spoken)
  if (spoken && spoken !== seen) { setSeen(spoken); if (state !== 'saving') { setCard(spoken); setAnyway(false); setError('') } }

  /** Apply an edit, then ask the server to re-check the whole form (debounced so typing does not flood it). */
  const edit = (next: Card, instant = false, freshTerms = false) => {
    setCard(next)
    setError('')
    setAnyway(false)
    const mine = ++seq.current
    window.clearTimeout(timer.current)
    const run = async () => {
      setState('checking')
      try {
        const draft = draftOf(next, freshTerms)
        if (live) await live.onEdit(draft)
        else {
          const fresh = await api<Card>(bizPath(bid, '/agent/purchase-card'), { method: 'POST', body: draft })
          if (mine === seq.current) setCard(fresh)
        }
      } catch (e) {
        if (mine === seq.current) setError(friendlyApiError(e))
      } finally {
        if (mine === seq.current) setState('open')
      }
    }
    if (instant) void run()
    else { setState('checking'); timer.current = window.setTimeout(() => void run(), live ? 1000 : 600) }
  }
  const setLine = (i: number, patch: Partial<CardLine>, instant = false) => edit({ ...card, lines: card.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }, instant)
  const makeBag = async (l: CardLine) => {
    if (!l.item.id || !l.unit_help || !(await confirm({ title: `Keep ${l.item.name} in bags?`, message: `One bag is ${formatQty(l.unit_help.kg_per_bag)} kg. If this item has stock already, its number stays the same and is read as bags.`, confirmLabel: 'Keep in bags' }))) return
    try {
      await api(bizPath(bid, '/learning/units/fix'), { method: 'POST', body: { items: [{ id: l.item.id }] } })
      toast.success('Item changed to bags')
      edit(card, true)
    } catch (e) { setError(friendlyApiError(e)) }
  }
  const setTerms = (patch: Partial<Terms>) => edit({ ...card, terms: { ...card.terms, ...patch } })

  const save = async (allowDuplicate: boolean) => {
    if (saving.current) return // a second tap before the first save answers must not make a second purchase
    saving.current = true
    window.clearTimeout(timer.current)
    seq.current++
    setState('saving')
    setError('')
    try {
      const note = saveWith ? await saveWith(draftOf(card), allowDuplicate) : (await api<{ note?: string }>(bizPath(bid, '/agent/purchase-card/save'), { method: 'POST', body: { ...draftOf(card), allow_duplicate: allowDuplicate } }))?.note
      setState('saved')
      void qc.invalidateQueries()
      onSaved(note ?? 'Saved.')
    } catch (e) {
      setState('open')
      const d = e instanceof ApiError && e.detail && typeof e.detail === 'object' ? (e.detail as { code?: string; card?: Card }) : null
      if (d?.card) setCard(d.card)
      if (d?.code === 'duplicate_purchase') setAnyway(true)
      setError(friendlyApiError(e))
      saving.current = false
    }
  }

  if (state === 'saved') return <div data-testid="purchase-card" className="rounded-2xl border border-border bg-card p-4"><p className="font-semibold text-success">Saved</p></div>

  const busy = state === 'saving'
  const asked = card.issues.length > 0
  const t = card.terms
  const paper = card.photo?.total
  const page = !!live?.page

  /** One detail: label, value, and the box to change it when tapped. A missing one glows. */
  const row = (key: string, label: string, value: string, problems: string[], editor: ReactNode, hint = '', testid?: string, warn = false) => {
    const open = editing === key
    if (page && !open && !problems.length) return null
    return (
      <div key={key} data-testid={testid} className="py-0.5">
        {open ? (
          <form className="grid gap-2 rounded-xl bg-surface2 p-2.5" onSubmit={(e) => { e.preventDefault(); setEditing(null) }}>
            {editor}
            <Button type="submit" small variant="secondary" className="justify-self-end">{w('Done')}</Button>
          </form>
        ) : (
          <button type="button" disabled={busy} onClick={() => setEditing(key)} aria-label={`${label}: ${value || 'empty'}. ${problems[0] ?? 'Tap to change'}`} className={clsx('flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left', problems.length > 0 && 'field-asked')}>
            <span className="w-[74px] shrink-0 text-[15px] text-muted">{w(label)}</span>
            <span className="min-w-0 flex-1">
              {value && <span key={value} className="field-new block text-base leading-5 font-semibold break-words text-text">{value}</span>}
              {problems[0] ? <span className="block text-sm font-medium text-primary">{w(problems[0])}</span> : hint && <span className={clsx('block text-[13px]', warn ? 'font-semibold text-error' : 'text-muted')}>{w(hint)}</span>}
            </span>
            <Pencil className="size-4 shrink-0 text-muted" aria-hidden />
          </button>
        )}
      </div>
    )
  }
  const choices = (what: string, r: Resolved | null | undefined, pick: (c: Candidate) => void) =>
    r && r.state !== 'ok' && r.candidates.length > 0 && (
      <div className="grid gap-1.5 px-2 pb-2" role="group" aria-label={`Pick the ${what}`}>
        {r.candidates.map((c) => <button key={c.id} type="button" onClick={() => { setEditing(null); pick(c) }} className="min-h-12 rounded-xl border border-border bg-surface px-3 py-2 text-left text-base leading-5 font-semibold break-words text-link hover:bg-surface2">{c.name}</button>)}
        {r.how_many && <p className="text-[15px] text-body">{r.how_many} names match. Say the brand or size too.</p>}
      </div>
    )
  /** A photo or a waiting bill names somebody who is not in the list yet: added here, without leaving the form. */
  const addPerson = async (what: 'supplier' | 'broker' | 'item', name: string) => {
    if (what === 'item' || !(await confirm({ title: `Add ${name}?`, message: `Only the name is saved now. You can add the phone number later in Contacts.`, confirmLabel: `Add ${what}` }))) return
    const made = await api<{ id: string; name: string }>(bizPath(bid, `/${what}s`), { method: 'POST', body: { name } })
    toast.success(`${made.name} added`)
    void qc.invalidateQueries({ queryKey: [`${what}s`] })
    setEditing(null)
    edit(what === 'supplier' ? { ...card, supplier: picked({ id: made.id, name: made.name }) } : { ...card, broker: null, terms: { ...card.terms, broker_id: made.id, broker_name: made.name } }, true)
  }
  const onNew = live ? live.onMakeNew : addPerson
  const makeNew = (what: 'supplier' | 'broker' | 'item', r: Resolved | null | undefined) =>
    onNew && (live || what !== 'item') && r && r.state !== 'ok' && r.name && <div className="px-2 pb-2"><Button variant="secondary" disabled={busy} onClick={() => void onNew(what, r.name).catch((e) => setError(friendlyApiError(e)))} className="min-h-12 max-w-full" data-testid={`card-new-${what}`}><Plus className="size-4 shrink-0" aria-hidden /><span className="min-w-0 truncate">New {what}: {r.name}</span></Button></div>
  const named = (name: string): Resolved => ({ id: null, name, state: 'missing', candidates: [] })
  const picked = (c: Candidate): Resolved => ({ id: c.id, name: c.name, state: 'ok', candidates: [] })
  const brokerName = card.broker?.name || t.broker_name || ''
  const general = card.issues.filter((i) => i.line === null && !['supplier', 'date', 'broker', 'commission', 'discount', 'payment_days'].includes(i.field))

  if (page && !asked && !(card.ready && card.offer && offerText(card.offer)) && !card.similar && !card.tip && !live.needsTap && !error && !general.length && !card.lines.some(sellAsk)) return null

  return (
    <div data-testid={page ? 'talk-asks' : 'purchase-card'} className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-2xl border border-border bg-card p-3">
      <div>
        <div data-testid="card-supplier">
          {row('supplier', 'Supplier', card.supplier.name, issuesFor(card, null, 'supplier'), <Input autoFocus label="Supplier" value={card.supplier.name} onChange={(e) => edit({ ...card, supplier: named(e.target.value) })} />)}
          {choices('supplier', card.supplier, (c) => edit({ ...card, supplier: picked(c), broker: null }, true, true))}
          {makeNew('supplier', card.supplier)}
        </div>
        {card.lines.map((l, i) => {
          const h = l.hint
          const known = (v: number | null | undefined, from: PriceFrom | undefined) => (!h || !v ? '' : from === 'bill' ? [`Last ${priced(v, perWord(l, h.basis))}`, h.date && shortDate(h.date), h.supplier].filter(Boolean).join(', ') : `Saved price ${priced(v, perWord(l, h.basis))}`)
          const lastBuy = known(h?.rate, h?.rate_from) || (h?.saved_doubt ? `Saved price ${rs(h.saved_doubt)}: not clear if for a bag or a kg` : ''), lastSell = known(h?.sell, h?.sell_from)
          const many = card.lines.length > 1
          return (
            <div key={i} role="group" aria-label={`Item ${i + 1}`} data-testid={`card-line-${i}`} className={clsx(many && (!page || l.issues.length > 0) && 'mt-1 border-t border-border pt-1')}>
              {page && l.item.id && (l.issues.length > 0 || sellAsk(l)) && <p className="px-2 pt-1 text-base leading-5 font-semibold text-link">{l.item.name}</p>}
              <div data-testid={`card-item-${i}`}>
                {row(`item-${i}`, many ? `Item ${i + 1}` : 'Item', l.item.name, issuesFor(card, i, 'item', 'kg_per_bag'), (
                  <>
                    <Input autoFocus label="Item" value={l.item.name} onChange={(e) => setLine(i, { item: named(e.target.value) })} />
                    {many && <button type="button" onClick={() => { setEditing(null); edit({ ...card, lines: card.lines.filter((_, j) => j !== i) }, true) }} className="min-h-11 justify-self-start text-sm font-semibold text-error">Remove this item</button>}
                  </>
                ))}
                {choices('item', l.item, (c) => setLine(i, { item: picked(c) }, true))}
                {makeNew('item', l.item)}
              </div>
              {!page && l.item.state === 'ok' && l.item.id && <LineMemory bid={bid} itemId={l.item.id} supplierId={card.supplier.id} brokerId={t.broker_id ?? null} />}
              {row(`qty-${i}`, 'Quantity', l.qty != null ? `${formatQty(l.qty)} ${l.qty === 1 ? w(l.unit ?? '') : w(PLURAL[l.unit ?? ''] ?? l.unit ?? '')}`.trim() : '', issuesFor(card, i, 'qty', 'unit'), (
                <div className="grid grid-cols-2 gap-2">
                  <Num label="Quantity" value={l.qty} onChange={(v) => setLine(i, { qty: v })} testid={`card-qty-${i}`} />
                  <Select label="Unit" value={l.unit ?? ''} onChange={(e) => setLine(i, { unit: e.target.value || null }, true)} data-testid={`card-unit-${i}`} placeholder="Choose" options={UNITS.map((u) => ({ value: u, label: u }))} />
                </div>
              ), l.unit === 'bag' && l.kg_per_bag && l.qty ? `${formatQty(l.kg_per_bag * l.qty)} kg` : '')}
              {l.unit_help && l.item.id && (
                <div className="flex flex-wrap gap-2 px-2 pb-2" data-testid={`card-kept-in-kg-${i}`}>
                  <Chip onClick={() => { const k = l.unit_help!; setEditing(null); setLine(i, { qty: k.kg, unit: 'kg', rate: l.rate != null && l.rate_basis_key !== 'per_kg' ? Math.round((l.rate / k.kg_per_bag) * 10000) / 10000 : l.rate, rate_basis_key: null, selling_rate: l.selling_rate != null && l.selling_basis_key !== 'per_kg' ? Math.round((l.selling_rate / k.kg_per_bag) * 10000) / 10000 : l.selling_rate, selling_basis_key: null }, true) }}>Write {formatQty(l.unit_help.kg)} kg</Chip>
                  {l.unit_help.can_fix && <Chip onClick={() => void makeBag(l)}>Make it a {formatQty(l.unit_help.kg_per_bag)} kg bag</Chip>}
                </div>
              )}
              {row(`rate-${i}`, 'Buy rate', l.rate != null ? priced(l.rate, perWord(l, l.rate_basis_key)) : '', issuesFor(card, i, 'rate', 'rate_basis'), (
                <div className="grid grid-cols-2 gap-2">
                  <Num label="Buy rate ₹" value={l.rate} onChange={(v) => setLine(i, { rate: v, same_rate: false, rate_basis_key: l.rate_basis_key ?? (l.unit === 'bag' ? 'per_bag' : null) })} testid={`card-rate-${i}`} />
                  {l.unit === 'bag' && <Select label="Rate is" value={l.rate_basis_key === 'per_kg' ? 'per_kg' : 'per_bag'} onChange={(e) => setLine(i, { rate_basis_key: e.target.value as 'per_kg' | 'per_bag' }, true)} data-testid={`card-basis-${i}`} options={BASIS} />}
                </div>
              ), lastBuy, `card-buy-${i}`)}
              {l.rate == null && h?.rate && <div className="px-2 pb-1"><Chip onClick={() => { setEditing(null); setLine(i, { rate: h.rate, rate_basis_key: h.basis, same_rate: false }, true) }}>{w(h.rate_from === 'bill' ? 'Same as last' : 'Use saved price')}: {rs(h.rate)}</Chip></div>}
              {row(`sell-${i}`, 'Sell rate', l.selling_rate != null ? priced(l.selling_rate, perWord(l, l.selling_basis_key ?? l.rate_basis_key)) : '', issuesFor(card, i, 'selling_rate', 'selling_basis'), (
                <div className="grid grid-cols-2 gap-2">
                  <Num label="Sell rate ₹" value={l.selling_rate} onChange={(v) => setLine(i, { selling_rate: v, same_selling_rate: false, no_selling_rate: false })} testid={`card-sell-${i}`} />
                  {l.unit === 'bag' && <Select label="Rate is" value={(l.selling_basis_key ?? l.rate_basis_key) === 'per_kg' ? 'per_kg' : 'per_bag'} onChange={(e) => setLine(i, { selling_basis_key: e.target.value as 'per_kg' | 'per_bag' }, true)} data-testid={`card-sell-basis-${i}`} options={BASIS} />}
                </div>
              ), l.selling_note ?? (l.selling_rate == null && l.check?.includes('sell') ? 'Not clear on the photo' : l.selling_rate == null && !lastSell ? 'Optional' : lastSell), `card-selling-${i}`, !!l.selling_note)}
              {l.selling_rate == null && h?.sell && (!page || sellAsk(l)) && <div className="px-2 pb-1"><Chip onClick={() => { setEditing(null); setLine(i, { selling_rate: h.sell, selling_basis_key: h.basis, same_selling_rate: false, no_selling_rate: false }, true) }}>{page && `${w('Sell rate')}, `}{w(h.sell_from === 'bill' ? 'Same as last' : 'Use saved price')}: {rs(h.sell)}</Chip></div>}
            </div>
          )
        })}
        <div className={clsx(card.lines.length > 1 && !page && 'mt-1 border-t border-border pt-1')} data-testid="card-date">
          {row('date', 'Date', formatDate(card.purchase_date), issuesFor(card, null, 'date'), <Input autoFocus label="Date" type="date" value={card.purchase_date} onChange={(e) => edit({ ...card, purchase_date: e.target.value, confirm_date: false, photo: card.photo && { ...card.photo, no_date: false } })} />, card.photo?.no_date ? 'No date on the page, so today' : '')}
          {issuesFor(card, null, 'date').length > 0 && <Button small variant="secondary" onClick={() => edit({ ...card, confirm_date: true }, true)} className="ml-2">{w('Date is correct')}</Button>}
        </div>
        {(brokerName || more) && (
          <div data-testid="card-broker">
            {row('broker', 'Broker', brokerName, issuesFor(card, null, 'broker'), <Input autoFocus label="Broker" value={brokerName} onChange={(e) => edit({ ...card, broker: named(e.target.value), terms: { ...t, broker_id: null, broker_name: null } })} />)}
            {choices('broker', card.broker, (c) => edit({ ...card, broker: null, terms: { ...t, broker_id: c.id, broker_name: c.name } }, true))}
            {makeNew('broker', card.broker)}
          </div>
        )}
        {(commissionValue(t) != null || card.commission_said != null || more) && (
          <div data-testid="card-commission">
            {row('commission', 'Commission', commissionText(t) || (card.commission_said != null ? String(card.commission_said) : ''), issuesFor(card, null, 'commission'), (
              <div className="grid grid-cols-2 gap-2">
                <Num label="Commission" value={commissionValue(t) ?? card.commission_said ?? null} onChange={(v) => edit({ ...card, commission_said: null, terms: { ...t, ...commissionOf(v, t.commission_mode || 'percent') } })} testid="card-commission-value" />
                <Select label="It is" value={t.commission_mode || 'percent'} onChange={(e) => edit({ ...card, commission_said: null, terms: { ...t, ...commissionOf(commissionValue(t) ?? card.commission_said ?? null, e.target.value) } }, true)} data-testid="card-commission-kind" options={[...COMMISSION_KINDS]} />
              </div>
            ))}
            {card.commission_said != null && (
              <div className="flex flex-wrap gap-2 px-2 pb-2">
                {COMMISSION_KINDS.filter((k) => ['percent', 'flat_invoice'].includes(k.value) || card.lines.some((l) => l.unit === k.value.slice(5) || (k.value === 'flat_kg' && l.unit === 'bag'))).map((k) => <Chip key={k.value} onClick={() => edit({ ...card, commission_said: null, terms: { ...t, ...commissionOf(card.commission_said!, k.value) } }, true)}>{commissionText(commissionOf(card.commission_said!, k.value))}</Chip>)}
              </div>
            )}
          </div>
        )}
        {(t.payment_days != null || more) && row('days', 'Payment', t.payment_days != null ? `${t.payment_days} days` : '', issuesFor(card, null, 'payment_days'), <Num label="Payment days" value={t.payment_days} onChange={(v) => setTerms({ payment_days: v })} step="1" testid="card-payment-days" />)}
        {(!!t.discount || !!card.discount_rupees || more) && row('discount', 'Discount', t.discount ? `${t.discount}%` : card.discount_rupees ? rs(card.discount_rupees) : '', issuesFor(card, null, 'discount'), <Num label="Discount %" value={t.discount} onChange={(v) => edit({ ...card, discount_rupees: null, terms: { ...t, discount: v } })} testid="card-discount" />, t.discount && card.discount_money ? rs(card.discount_money) : '')}
        {(!!t.freight_amount || more) && row('freight', 'Freight', t.freight_amount ? rs(t.freight_amount) : '', [], (
          <>
            <Num label="Freight ₹" value={t.freight_amount} onChange={(v) => setTerms({ freight_amount: v })} testid="card-freight" />
            <label className="flex min-h-11 items-center gap-3 text-base text-text"><input type="checkbox" checked={t.freight_type === 'included'} onChange={(e) => edit({ ...card, terms: { ...t, freight_type: e.target.checked ? 'included' : 'separate' } }, true)} className="size-5 accent-primary" />Already in the rate</label>
          </>
        ), t.freight_amount && t.freight_type === 'included' ? 'Already in the rate' : '')}
        {(!!card.invoice_number || more) && row('invoice', 'Invoice', card.invoice_number ?? '', [], <Input autoFocus label="Invoice number" value={card.invoice_number ?? ''} onChange={(e) => edit({ ...card, invoice_number: e.target.value || null })} />)}
        {card.offer && offerText(card.offer) && !(page && !card.ready) && (
          <button type="button" disabled={busy} data-testid="card-offer" onClick={() => edit({ ...card, extras_asked: true, terms: { ...t, ...card.offer } }, true)} className="mt-1 block min-h-12 w-full rounded-xl border border-border bg-surface px-3 py-2 text-left hover:bg-surface2">
            <span className="block text-[13px] text-muted">{w('Same as last time?')}</span>
            <span className="block text-base leading-5 font-semibold break-words text-link">{offerText(card.offer)}</span>
          </button>
        )}
        {more && (
          <div className="px-2" data-testid="card-terms">
            <label className="flex min-h-11 items-center gap-3 text-base text-text"><input type="checkbox" checked={card.gst_inclusive} onChange={(e) => edit({ ...card, gst_inclusive: e.target.checked }, true)} className="size-5 accent-primary" />Rates already include GST</label>
          </div>
        )}
      </div>
      {!page && <div className="flex flex-wrap gap-x-5 px-2">
        <button type="button" onClick={() => { edit({ ...card, lines: [...card.lines, EMPTY_LINE] }, true); setEditing(`item-${card.lines.length}`) }} className="inline-flex min-h-10 items-center gap-1 text-[15px] font-semibold text-link"><Plus className="size-4" aria-hidden />{w('Add item')}</button>
        <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} className="min-h-10 text-[15px] font-semibold text-link" data-testid="card-more">{w(more ? 'Fewer details' : 'More details')}</button>
        {live?.onFull && <button type="button" onClick={live.onFull} disabled={busy} data-testid="card-full-page" className="min-h-10 text-[15px] font-semibold text-link">{w('Open full page')}</button>}
      </div>}

      {!!paper && card.total != null && Math.abs(paper - card.total) > 1 && <p role="alert" data-testid="card-paper-total" className="rounded-xl bg-warning-bg px-3 py-2 text-sm font-semibold text-warning">The paper says {rs(paper)}. This adds up to {rs(card.total)}. Check the lines.</p>}
      {general.map((i) => <p key={i.message} role="alert" className="px-2 text-sm font-semibold text-error">{w(i.message)}</p>)}
      {card.tip && <p data-testid="card-tip" className="rounded-xl bg-primary-soft px-3 py-2 text-[15px] leading-5 font-semibold text-text">{card.tip}</p>}
      {card.similar && <p role="alert" data-testid="card-similar" className="rounded-xl bg-warning-bg px-3 py-2 text-[15px] font-semibold text-warning">Bill {card.similar.bill} was just saved with the same supplier, items and amount. Save only if this is another one.</p>}
      {live?.needsTap && !card.similar && <p role="alert" className="rounded-xl bg-warning-bg px-3 py-2 text-sm font-semibold text-warning" data-testid="card-needs-tap">{w(page && live.needsTap.startsWith('The page has') ? live.needsTap : 'Check the price, then press Save. It looks unusual.')}</p>}
      {error && <p role="alert" className="px-2 text-sm font-semibold text-error" data-testid="card-error">{error}</p>}

      {!page && <div className="flex items-center gap-2 border-t border-border px-2 pt-2.5">
        <p className="min-w-0 flex-1" data-testid="card-total" aria-live="polite">
          <span className="block text-[13px] text-muted">{w(state === 'checking' ? 'Checking…' : 'Total')}</span>
          <span key={card.total ?? 0} className={clsx('block text-xl leading-6 font-bold whitespace-nowrap text-text', card.total != null && 'field-new')}>{card.total != null ? rs(card.total) : asked ? '—' : ''}</span>
        </p>
        <Button variant="secondary" onClick={onDismiss} disabled={busy} className="min-h-12 px-4">{w(cancel)}</Button>
        {!(anyway || card.similar) && <Button onClick={() => void save(false)} disabled={busy || state === 'checking' || !card.ready} data-testid="card-save" className="min-h-12 px-6">{w(busy ? 'Saving…' : 'Save')}</Button>}
        {(anyway || card.similar) && <Button onClick={() => void save(true)} disabled={busy || state === 'checking' || !card.ready} data-testid="card-save-anyway" className="min-h-12 px-4">{w('Save anyway')}</Button>}
      </div>}
      {!page && <p className="px-2 text-[13px] text-muted">{w('Stock is added when the goods are received.')}</p>}
    </div>
  )
}
