/** New items for the catalog, one or a group: one short line per detail, tap a line to change it. In a group each item is one row that opens.
 * The server names, checks and saves; a group is saved together or not at all. Nothing is saved until Save, or a spoken yes in a live talk. */
import { useQueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ApiError, api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Chip, Input, Select, formatMoney, formatQty } from '@/ui'
import { ChevronDown, ChevronUp, Pencil, Plus } from '@/ui/icons'
import { itemDraftOf, newLine, type Basis, type ItemCardData, type ItemDraft, type NewItem, type SavedItem } from './itemDraft'
import type { Candidate, Resolved } from './purchaseDraft'

const UNITS = ['bag', 'kg', 'box', 'tin', 'piece']
const SIZE: Record<string, string> = { bag: 'Kg in one bag', box: 'Pieces in one box', tin: 'In one tin' }
const BASIS = [{ value: 'per_unit', label: 'per bag' }, { value: 'per_kg', label: 'per kg' }]
const num = (v: string): number | null => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v))
const rs = (v: number) => formatMoney(v).replace(/\.00$/, '')
const per = (l: NewItem, b?: Basis | null) => (b === 'per_kg' ? 'kg' : (l.unit ?? ''))
const sizeWords = (l: NewItem) => (!l.size ? '' : l.unit === 'bag' ? `${formatQty(l.size)} kg` : l.unit === 'box' ? `${formatQty(l.size)} pieces` : l.unit === 'tin' ? `${formatQty(l.size)} ${l.size_unit === 'litre' ? 'litre' : 'kg'}` : '')
const NONE: Resolved = { id: null, name: '', state: 'missing', candidates: [] }

function Num({ label, value, onChange, autoFocus }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void; autoFocus?: boolean }) {
  return <Input label={label} autoFocus={autoFocus} inputMode="decimal" type="number" step="any" min="0" value={value ?? ''} onChange={(e) => onChange(num(e.target.value))} />
}

export interface SavedItems { say: { en: string }; undo_code?: string; items?: SavedItem[] }
export interface LiveItems { card: ItemCardData; needsTap: string; onEdit: (d: ItemDraft) => Promise<void> }

export function ItemCard({ bid, initial, onSaved, onDismiss, live, cancel = 'Cancel', save: saveWith }: { cancel?: string; bid: string; initial: ItemCardData; /** a request that waits for approval is saved through its own address */ save?: (draft: ItemDraft) => Promise<SavedItems>; onSaved: (note: string, undo?: string, items?: SavedItem[]) => void; onDismiss: () => void; live?: LiveItems }) {
  const qc = useQueryClient()
  const [card, setCard] = useState(initial)
  const [state, setState] = useState<'open' | 'checking' | 'saving' | 'saved'>('open')
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [opened, setOpened] = useState<number | null>(null)
  const [more, setMore] = useState(false)
  const seq = useRef(0)
  const saving = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const spoken = live?.card
  const [seen, setSeen] = useState(spoken)
  if (spoken && spoken !== seen) { setSeen(spoken); if (state !== 'saving') { setCard(spoken); setError('') } }

  const edit = (next: ItemCardData, instant = false) => {
    setCard(next)
    setError('')
    const mine = ++seq.current
    window.clearTimeout(timer.current)
    const run = async () => {
      setState('checking')
      try {
        const draft = itemDraftOf(next)
        if (live) await live.onEdit(draft)
        else {
          const fresh = await api<ItemCardData>(bizPath(bid, '/agent/item-card'), { method: 'POST', body: { draft } })
          if (mine === seq.current) setCard(fresh)
        }
      } catch (e) { if (mine === seq.current) setError(friendlyApiError(e)) } finally { if (mine === seq.current) setState('open') }
    }
    if (instant) void run()
    else { setState('checking'); timer.current = window.setTimeout(() => void run(), 800) }
  }
  const setLine = (i: number, patch: Partial<NewItem>, instant = false) => edit({ ...card, lines: card.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }, instant)
  const drop = (i: number) => { setEditing(null); setOpened(null); edit({ ...card, lines: card.lines.filter((_, j) => j !== i) }, true) }

  const save = async () => {
    if (saving.current) return
    saving.current = true
    window.clearTimeout(timer.current)
    seq.current++
    setState('saving')
    setError('')
    try {
      const out = saveWith ? await saveWith(itemDraftOf(card)) : await api<SavedItems>(bizPath(bid, '/agent/item-card/save'), { method: 'POST', body: { draft: itemDraftOf(card) } })
      setState('saved')
      void qc.invalidateQueries()
      onSaved(out.say.en, out.undo_code, out.items)
    } catch (e) {
      setState('open')
      const d = e instanceof ApiError && e.detail && typeof e.detail === 'object' ? (e.detail as { card?: ItemCardData }) : null
      if (d?.card) setCard(d.card)
      setError(friendlyApiError(e))
      saving.current = false
    }
  }
  if (state === 'saved') return <div data-testid="item-card" className="rounded-2xl border border-border bg-card p-4"><p className="font-semibold text-success">Saved</p></div>

  const busy = state === 'saving'
  const many = card.lines.length > 1
  const problems = (line: number | null, ...f: string[]) => card.issues.filter((i) => i.line === line && f.includes(i.field)).map((i) => i.message)
  const row = (key: string, label: string, value: string, bad: string[], editor: ReactNode, hint = '', warn = false) => (
    <div key={key} data-testid={`new-${key}`} className="py-0.5">
      {editing === key ? (
        <form className="grid gap-2 rounded-xl bg-surface2 p-2.5" onSubmit={(e) => { e.preventDefault(); setEditing(null) }}>{editor}<Button type="submit" small variant="secondary" className="justify-self-end">Done</Button></form>
      ) : (
        <button type="button" disabled={busy} onClick={() => setEditing(key)} aria-label={`${label}: ${value || 'empty'}. ${bad[0] ?? 'Tap to change'}`} className={clsx('flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left', bad.length > 0 && 'field-asked')}>
          <span className="w-[92px] shrink-0 text-[15px] text-muted">{label}</span>
          <span className="min-w-0 flex-1">
            {value && <span key={value} className="field-new block text-base leading-5 font-semibold break-words text-text">{value}</span>}
            {bad[0] ? <span className="block text-sm font-medium text-primary">{bad[0]}</span> : hint && <span className={clsx('block text-[13px]', warn ? 'font-semibold text-error' : 'text-muted')}>{hint}</span>}
          </span>
          <Pencil className="size-4 shrink-0 text-muted" aria-hidden />
        </button>
      )}
    </div>
  )
  const picks = (what: string, list: Candidate[], pick: (c: Candidate) => void) => list.length > 0 && (
    <div className="flex flex-wrap gap-2 px-2 pb-2" role="group" aria-label={`Pick the ${what}`}>{list.map((c) => <Chip key={c.id} onClick={() => { setEditing(null); pick(c) }}>{c.name}</Chip>)}</div>
  )
  const picked = (c: Candidate): Resolved => ({ ...c, state: 'ok', candidates: [] })

  const party = (key: 'supplier' | 'broker', label: string) => {
    const r = card[key], usual = card.offer[key]
    if (!r.name && !usual && !more && editing !== key) return null
    return (
      <div key={key}>
        {row(key, label, r.name, problems(null, key), <Input autoFocus label={label} value={r.name} onChange={(e) => edit({ ...card, [key]: { ...NONE, name: e.target.value } })} />, r.name ? '' : 'Optional')}
        {r.state !== 'ok' && picks(key, r.candidates, (c) => edit({ ...card, [key]: picked(c) }, true))}
        {!r.name && usual && <div className="px-2 pb-2"><Chip onClick={() => { setEditing(null); edit({ ...card, [key]: picked(usual) }, true) }}>Usual: {usual.name}</Chip></div>}
        {r.name && r.state !== 'ok' && <button type="button" onClick={() => { setEditing(null); edit({ ...card, [key]: NONE }, true) }} className="min-h-11 px-2 text-[15px] font-semibold text-link">Leave the {key} out</button>}
      </div>
    )
  }

  const details = (l: NewItem, i: number) => (
    <div key={i}>
      {row(`name-${i}`, 'Name', l.name, problems(i, 'name', 'similar'), <Input autoFocus label="Item name" value={l.name} onChange={(e) => setLine(i, { name: e.target.value, size: /\d\s*(kg|l)/i.test(e.target.value) ? null : l.size, is_new: false })} />)}
      {l.same && <div className="flex flex-wrap gap-2 px-2 pb-2">{!l.same.exact && <Button small variant="secondary" onClick={() => setLine(i, { is_new: true }, true)}>No, it is new</Button>}{many && <Button small variant="secondary" onClick={() => drop(i)}>{l.same.exact ? 'Remove' : 'Same item, remove'}</Button>}</div>}
      {row(`unit-${i}`, 'Unit', [l.unit ?? '', sizeWords(l)].filter(Boolean).join(', '), problems(i, 'unit', 'size'), (
        <div className="grid grid-cols-2 gap-2">
          <Select label="Unit" value={l.unit ?? ''} onChange={(e) => setLine(i, { unit: e.target.value || null, size: null }, true)} placeholder="Choose" options={UNITS.map((u) => ({ value: u, label: u }))} />
          {l.unit && SIZE[l.unit] && <Num label={SIZE[l.unit]!} value={l.size} onChange={(v) => setLine(i, { size: v })} />}
          {l.unit === 'tin' && <Select label="Measured in" value={l.size_unit} onChange={(e) => setLine(i, { size_unit: e.target.value as 'kg' | 'litre' }, true)} options={[{ value: 'kg', label: 'kg' }, { value: 'litre', label: 'litre' }]} />}
        </div>
      ), !l.size && (l.unit === 'box' || l.unit === 'tin') ? `${SIZE[l.unit]}: not given` : '')}
      {row(`type-${i}`, 'Subcategory', l.type.name, problems(i, 'type'), <Select label="Subcategory" autoFocus value={l.type.id ?? ''} onChange={(e) => { const c = card.types.find((t) => t.id === e.target.value); if (c) setLine(i, { type: picked(c) }, true) }} placeholder="Choose" options={card.types.map((t) => ({ value: t.id, label: t.name }))} />, l.type.suggested ? 'Same as items like it' : '')}
      {l.type.state !== 'ok' && picks('subcategory', l.type.candidates, (c) => setLine(i, { type: picked(c) }, true))}
      {card.money && row(`rates-${i}`, 'Rates', [l.buy != null ? `Buy ${rs(l.buy)} a ${per(l, l.basis)}` : '', l.sell != null ? `Sell ${rs(l.sell)} a ${per(l, l.sell_basis ?? l.basis)}` : ''].filter(Boolean).join(', '), problems(i, 'buy', 'sell'), (
        <div className="grid grid-cols-2 gap-2">
          <Num autoFocus label="Buy rate ₹" value={l.buy} onChange={(v) => setLine(i, { buy: v })} />
          <Num label="Sell rate ₹" value={l.sell} onChange={(v) => setLine(i, { sell: v })} />
          {l.unit === 'bag' && <Select label="Rates are" value={l.basis ?? 'per_unit'} onChange={(e) => setLine(i, { basis: e.target.value as Basis, sell_basis: e.target.value as Basis }, true)} options={BASIS} />}
        </div>
      ), l.note ?? 'Optional', !!l.note)}
      {(more || l.reorder != null) && row(`reorder-${i}`, 'Reorder at', l.reorder != null ? formatQty(l.reorder) : '', problems(i, 'reorder'), <Num autoFocus label="Reorder level" value={l.reorder} onChange={(v) => setLine(i, { reorder: v })} />)}
      {(more || l.hsn || l.tax != null) && row(`tax-${i}`, 'HSN and tax', [l.hsn, l.tax != null ? `${formatQty(l.tax)}%` : ''].filter(Boolean).join(', '), problems(i, 'tax'), <div className="grid grid-cols-2 gap-2"><Input label="HSN" value={l.hsn ?? ''} onChange={(e) => setLine(i, { hsn: e.target.value || null })} /><Num label="Tax %" value={l.tax} onChange={(v) => setLine(i, { tax: v })} /></div>)}
    </div>
  )

  return (
    <div data-testid="item-card" className="grid grid-cols-[minmax(0,1fr)] gap-2 rounded-2xl border border-border bg-card p-3">
      <p className="px-2 text-[13px] font-semibold text-muted">{many ? `${card.lines.length} new items` : 'New item'}</p>
      {many ? (
        <ul className="divide-y divide-border">{card.lines.map((l, i) => {
          const bad = card.issues.find((x) => x.line === i)
          const open = opened === i
          return (
            <li key={i} data-testid={`new-line-${i}`}>
              <button type="button" aria-expanded={open} onClick={() => { setEditing(null); setOpened(open ? null : i) }} className={clsx('flex min-h-[52px] w-full items-center gap-3 rounded-xl px-2 py-1 text-left', bad && !open && 'field-asked')}>
                <span className="min-w-0 flex-1">
                  <span className="block text-base leading-5 font-semibold break-words text-text">{l.name || 'No name yet'}</span>
                  <span className={clsx('block truncate text-[13px]', bad ? 'font-medium text-primary' : 'text-muted')}>{bad?.message ?? [l.unit, sizeWords(l), l.type.name, l.buy != null ? `buy ${rs(l.buy)}` : '', l.sell != null ? `sell ${rs(l.sell)}` : ''].filter(Boolean).join(' · ')}</span>
                </span>
                {open ? <ChevronUp className="size-5 shrink-0 text-muted" aria-hidden /> : <ChevronDown className="size-5 shrink-0 text-muted" aria-hidden />}
              </button>
              {open && <div className="pb-2">{details(l, i)}<button type="button" onClick={() => drop(i)} className="min-h-11 px-2 text-[15px] font-semibold text-error">Remove this item</button></div>}
            </li>
          )
        })}</ul>
      ) : card.lines.map(details)}
      <div className={clsx(many && 'border-t border-border pt-1')}>{party('supplier', 'Supplier')}{party('broker', 'Broker')}</div>
      <div className="flex flex-wrap gap-x-5 px-2">
        <button type="button" onClick={() => { const n = card.lines.length; edit({ ...card, lines: [...card.lines, newLine(card.lines[n - 1])] }, true); setOpened(n); setEditing(`name-${n}`) }} className="inline-flex min-h-10 items-center gap-1 text-[15px] font-semibold text-link"><Plus className="size-4" aria-hidden />Add another</button>
        <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} className="min-h-10 text-[15px] font-semibold text-link">{more ? 'Fewer details' : 'More details'}</button>
      </div>
      {card.issues.filter((i) => i.line === null && !['supplier', 'broker'].includes(i.field)).map((i) => <p key={i.message} role="alert" className="px-2 text-sm font-semibold text-error">{i.message}</p>)}
      {live?.needsTap && <p role="alert" className="rounded-xl bg-warning-bg px-3 py-2 text-sm font-semibold text-warning">{live.needsTap.startsWith('The selling') ? 'The sell rate is below the buy rate. Check it, then press Save.' : live.needsTap}</p>}
      {error && <p role="alert" className="px-2 text-sm font-semibold text-error" data-testid="item-card-error">{error}</p>}
      <div className="flex items-center gap-2 border-t border-border px-2 pt-2.5">
        <p className="min-w-0 flex-1 text-[13px] text-muted" aria-live="polite">{state === 'checking' ? 'Checking…' : ''}</p>
        <Button variant="secondary" onClick={onDismiss} disabled={busy} className="min-h-12 px-4">{cancel}</Button>
        <Button onClick={() => void save()} disabled={busy || state === 'checking' || !card.ready} data-testid="item-card-save" className="min-h-12 px-6">{busy ? 'Saving…' : many ? `Save ${card.lines.length}` : 'Save'}</Button>
      </div>
    </div>
  )
}
