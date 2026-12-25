/** One simple form for every other change: supplier, broker, category, item edit, goods received, damage, payment, bill edit or cancel.
 * The server says which fields there are, what they were before and what is missing. Nothing is saved until Save, or a spoken yes in a live talk. */
import { useQueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { Fragment, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { useWord } from '@/features/advisor/talkWords'
import { Button, Input, Select, formatMoney, formatQty } from '@/ui'

type Value = string | number | boolean | null | undefined
export interface ChangeField { key: string; label: string; kind: 'text' | 'phone' | 'number' | 'money' | 'select' | 'pick'; value: Value; was: Value; options: [string, string][] | null; hint: string; /** a heading above the field, such as the item */ title?: string }
export interface ChangeCardData {
  action: string
  title: string
  /** all that is sent back; the fields only draw it */
  values: Record<string, Value>
  fields: ChangeField[]
  facts: [string, string][]
  issues: { field: string; message: string }[]
  warning: string
  /** this change needs a page of its own */
  open: { to: string; label: string; why: string } | null
  /** a nearly equal name is there: "No, it is new" */
  ask_new: boolean
  ready: boolean
}
export interface LiveChange { card: ChangeCardData; needsTap: string; onEdit: (values: ChangeCardData['values']) => Promise<void> }
export interface Saved { say: { en: string }; to?: string | null; id?: string }

const shown = (f: ChangeField, v: Value) => (v == null || v === '' ? 'empty' : f.kind === 'money' ? formatMoney(Number(v)).replace(/\.00$/, '') : f.kind === 'number' ? formatQty(Number(v)) : String(v))

export function ChangeCard({ bid, initial, onSaved, onDismiss, live, cancel = 'Cancel', save: saveWith }: {
  bid: string; initial: ChangeCardData; onSaved: (note: string, to?: string | null, id?: string) => void; onDismiss: () => void; live?: LiveChange; cancel?: string
  /** used by a request that waits for approval: it is saved through its own address */
  save?: (values: ChangeCardData['values']) => Promise<Saved>
}) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const [card, setCard] = useState(initial)
  const word = useWord()
  const w = live ? word : (x: string) => x
  const [state, setState] = useState<'open' | 'checking' | 'saving' | 'saved'>('open')
  const [error, setError] = useState('')
  const seq = useRef(0)
  const saving = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const spoken = live?.card
  const [seen, setSeen] = useState(spoken)
  if (spoken && spoken !== seen) { setSeen(spoken); if (state !== 'saving') { setCard(spoken); setError('') } }

  const edit = (patch: ChangeCardData['values'], instant = false) => {
    const values = { ...card.values, ...patch }
    setCard({ ...card, values, fields: card.fields.map((f) => (f.key in patch ? { ...f, value: patch[f.key] } : f)) })
    setError('')
    const mine = ++seq.current
    window.clearTimeout(timer.current)
    const run = async () => {
      setState('checking')
      try {
        if (live) await live.onEdit(values)
        else {
          const fresh = await api<ChangeCardData>(bizPath(bid, '/agent/change-card'), { method: 'POST', body: { action: card.action, draft: values } })
          if (mine === seq.current) setCard(fresh)
        }
      } catch (e) { if (mine === seq.current) setError(friendlyApiError(e)) } finally { if (mine === seq.current) setState('open') }
    }
    if (instant) void run()
    else { setState('checking'); timer.current = window.setTimeout(() => void run(), 700) }
  }

  const save = async () => {
    if (saving.current) return
    saving.current = true
    window.clearTimeout(timer.current)
    seq.current++
    setState('saving')
    setError('')
    try {
      const out = saveWith ? await saveWith(card.values) : await api<Saved>(bizPath(bid, '/agent/change-card/save'), { method: 'POST', body: { action: card.action, draft: card.values } })
      setState('saved')
      void qc.invalidateQueries()
      onSaved(out.say.en, out.to, out.id)
    } catch (e) {
      setState('open')
      const d = e instanceof ApiError && e.detail && typeof e.detail === 'object' ? (e.detail as { card?: ChangeCardData }) : null
      if (d?.card) setCard(d.card)
      setError(friendlyApiError(e))
      saving.current = false
    }
  }
  if (state === 'saved') return <div data-testid="change-card" className="rounded-2xl border border-border bg-card p-4"><p className="font-semibold text-success">{card.action.startsWith('delete_') ? 'Deleted' : 'Saved'}</p></div>

  const busy = state === 'saving'
  const issue = (key: string) => card.issues.find((i) => i.field === key)?.message
  const drawn = new Set(card.fields.map((f) => f.key))
  const removes = card.action.startsWith('delete_')
  const danger = removes || card.action === 'cancel_purchase'
  const field = (f: ChangeField) => {
    const err = issue(f.key)
    const old = f.was !== null && f.was !== undefined && f.was !== '' && f.value !== f.was ? `Now ${shown(f, f.was)}` : ''
    const small = f.kind === 'number' || f.kind === 'money' || f.kind === 'select' || f.key === 'hsn' || f.key === 'rack'
    const common = { label: f.kind === 'money' ? `${w(f.label)} ₹` : w(f.label), error: err, hint: [old, f.hint].filter(Boolean).join(' ') || undefined, disabled: busy, 'data-testid': `change-${f.key.startsWith('got:') ? 'got' : f.key.startsWith('bad:') ? 'bad' : f.key}` }
    return (
      <Fragment key={f.key}>
      {f.title && <p className="col-span-2 -mb-1 text-base leading-5 font-semibold break-words text-text">{f.title}</p>}
      <div className={clsx('min-w-0', small ? 'col-span-1' : 'col-span-2')}>
        {f.kind === 'pick' || f.kind === 'select' ? (
          <Select {...common} value={f.kind === 'select' ? String(f.value ?? '') : String(card.values[`${f.key}_id`] ?? '')} placeholder="Choose"
            options={(f.options ?? []).map(([value, label]) => ({ value, label }))}
            onChange={(e) => { const v = e.target.value; edit(f.kind === 'select' ? { [f.key]: v } : { [f.key]: f.options?.find(([id]) => id === v)?.[1] ?? '', [`${f.key}_id`]: v || null }, true) }} />
        ) : f.kind === 'number' || f.kind === 'money' ? (
          <Input {...common} type="number" inputMode="decimal" min="0" step="any" value={f.value == null ? '' : String(f.value)} onChange={(e) => edit({ [f.key]: e.target.value.trim() === '' ? null : Number(e.target.value) })} />
        ) : (
          <Input {...common} type={f.kind === 'phone' ? 'tel' : 'text'} value={f.value == null ? '' : String(f.value)} onChange={(e) => edit({ [f.key]: e.target.value, [`${f.key}_id`]: null })} />
        )}
        {f.key === 'name' && card.ask_new && <Button small variant="secondary" className="mt-2" disabled={busy} onClick={() => edit({ is_new: true }, true)}>No, it is new</Button>}
      </div>
      </Fragment>
    )
  }
  return (
    <div data-testid="change-card" className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-2xl border border-border bg-card p-4">
      <p className="text-[13px] font-semibold text-muted">{card.title}</p>
      {card.facts.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
          {card.facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-[13px] text-muted">{k}</dt><dd className="text-base leading-5 font-semibold break-words text-text">{v}</dd></div>)}
        </dl>
      )}
      <div className="grid grid-cols-2 items-start gap-3">{card.fields.map(field)}</div>
      {card.issues.filter((i) => !drawn.has(i.field)).map((i) => <p key={i.message} role="alert" className="text-[15px] font-semibold text-error">{i.message}</p>)}
      {card.warning && <p role="status" className="rounded-xl bg-primary-soft px-3 py-2 text-[15px] font-semibold text-text">{card.warning}</p>}
      {card.open && (
        <div className="grid justify-items-start gap-2 rounded-xl bg-primary-soft p-3">
          <p className="text-[15px] text-text">{card.open.why}</p>
          <Button onClick={() => void nav(card.open!.to)}>{card.open.label}</Button>
        </div>
      )}
      {error && <p role="alert" className="text-sm font-semibold text-error" data-testid="change-card-error">{error}</p>}
      <div className="flex items-center gap-2 border-t border-border pt-3">
        <p className="min-w-0 flex-1 text-[13px] text-muted" aria-live="polite">{state === 'checking' ? 'Checking…' : ''}</p>
        <Button variant="secondary" onClick={onDismiss} disabled={busy} className="min-h-12 px-4">{w(removes ? 'Keep it' : danger ? 'Keep the bill' : cancel)}</Button>
        <Button variant={danger ? 'danger' : undefined} onClick={() => void save()} disabled={busy || state === 'checking' || !card.ready} data-testid="change-card-save" className="min-h-12 px-6">{busy ? (removes ? 'Deleting…' : 'Saving…') : removes ? 'Delete' : danger ? 'Cancel bill' : 'Save'}</Button>
      </div>
    </div>
  )
}
