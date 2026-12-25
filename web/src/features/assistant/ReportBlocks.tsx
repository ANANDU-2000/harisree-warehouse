/** One answer drawn as a small report. Every number, word and comparison comes finished from the server; this file only lays it out.
 * It always fits one phone screen: the parts share one place behind small tabs, and long lists open full screen. */
import { clsx } from 'clsx'
import { api, bizPath } from '@/api/client'
import { useSession } from '@/auth/session'
import { ArrowDown, ArrowUp, ChevronRight, Share2, Volume2 } from '@/ui/icons'
import { createContext, lazy, Suspense, useContext, useId, useState } from 'react'
import { Link } from 'react-router'
import { CallButton } from '@/features/learning/CallButton'
import { useGuide } from '@/features/guide/guide'
import type { Lang } from '@/features/guide/steps'
import { Marked } from './Rich'
import { hasMalayalam, word } from './words'
import { Button, formatMoney, formatQty, Input, Sheet, toast } from '@/ui'

type Kind = 'money' | 'count' | 'qty'
type Tone = 'good' | 'warn' | 'bad' | 'info'
interface Metric { label: string; value: number; kind: Kind; unit?: string; tone?: Tone; change?: number; was?: number; hint?: string }
interface BarItem { id?: string | null; label: string; value: number; to?: string }
interface Row { id: string; title: string; sub?: string; value: number; /** shown in place of the number, such as a time */ text?: string; unit?: string; kind: Kind; tone?: Tone; status?: string | null; max?: number; to?: string }
export interface Report {
  topic: string
  title: string
  period?: string
  say: { en: string; ml: string }
  metrics: Metric[]
  trend?: { title: string; kind: Kind; chart?: 'line'; points: { label: string; value: number }[] }
  /** `total` = these are parts of one whole, so a pie makes sense too */
  bars?: { title: string; tab?: string; kind: Kind; items: BarItem[]; total?: number; chart?: 'pie' }
  rows?: Row[]
  rows_title?: string
  more?: number
  bills?: Row[]
  bills_more?: number
  /** the part to show first */
  open?: 'bills' | 'rows' | 'bars' | 'trend'
  /** the days shown, and what to ask the server again for other days */
  dates?: { key: string; from: string; to: string }
  again?: Record<string, string>
  /** people to ring, with a Call button */
  calls?: { role: 'Supplier' | 'Broker'; id: string; name: string; phone: string | null }[]
  action?: { label: string; to: string }
  /** the record the answer came from: its day, and where it opens */
  source?: { date: string; to: string }
  /** how-to: the guide's own steps */
  steps?: { en: string; ml: string }[]
  about?: string
  /** the data has no answer */
  missing?: boolean
}
const dayOf = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

const TrendChart = lazy(() => import('./TrendChart'))
const SharePie = lazy(() => import('./SharePie'))
const DATES = [['today', 'Today'], ['week', 'Week'], ['month', 'Month']] as const
const INK: Record<Tone, string> = { good: 'text-success', warn: 'text-warning', bad: 'text-error', info: 'text-text' }
const FILL: Record<Tone, string> = { good: 'bg-success', warn: 'bg-accent', bad: 'bg-error', info: 'bg-primary' }
const CHIP: Record<Tone, string> = { good: 'bg-success-bg text-success', warn: 'bg-warning-bg text-warning', bad: 'bg-error-bg text-error', info: 'bg-surface2 text-text' }
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const show = (v: number, kind: Kind) => (kind === 'money' ? (Math.abs(v) >= 1000 ? rupees.format(v) : formatMoney(v)) : formatQty(v))

/** The language of the answer being drawn, for its labels. */
const Words = createContext<Lang>('en')
const useWord = () => { const l = useContext(Words); return (x: string) => word(x, l) }

function Figure({ m }: { m: Metric }) {
  const w = useWord()
  const up = (m.change ?? 0) > 0
  return (
    <div className="min-w-0">
      <dt className="text-[13px] leading-5 text-muted">{w(m.label)}</dt>
      <dd className={clsx('text-xl leading-7 font-bold whitespace-nowrap', m.tone ? INK[m.tone] : m.kind === 'money' ? 'text-primary' : 'text-text')}>{show(m.value, m.kind)}{m.unit && <span className="text-[13px] font-semibold"> {w(m.unit)}</span>}</dd>
      {m.change != null && (
        <dd className="flex items-center text-[13px] font-semibold text-text">
          {m.change === 0 ? w('Same as before') : <>{up ? <ArrowUp className="size-3.5" aria-hidden /> : <ArrowDown className="size-3.5" aria-hidden />}{formatQty(Math.abs(m.change))}% {w(up ? 'more' : 'less')}</>}
        </dd>
      )}
      {m.hint && m.change == null && <dd className="truncate text-[13px] text-muted">{w(m.hint)}</dd>}
    </div>
  )
}

function RowList({ rows }: { rows: Row[] }) {
  const w = useWord()
  return (
    <ul className="divide-y divide-border">{rows.map((x) => {
      const tone = x.tone ?? 'info'
      const body = (
        <>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2"><b className="min-w-0 truncate text-[15px] font-semibold text-text">{w(x.title)}</b>{x.status && <span className={clsx('shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold', CHIP[tone])}>{w(x.status)}</span>}</span>
            {x.sub && <span className="block truncate text-[13px] text-muted">{w(x.sub)}</span>}
            {x.max ? <span className="mt-1 block h-1 max-w-64 rounded-full bg-surface2" aria-hidden><span className={clsx('bar-grow block h-1 rounded-full', FILL[tone])} style={{ width: `${Math.max(2, Math.min(100, (x.value / x.max) * 100))}%` }} /></span> : null}
          </span>
          <span className={clsx('shrink-0 text-right text-[15px] font-bold', tone === 'bad' ? 'text-error' : 'text-text')}>{x.text ? w(x.text) : x.value == null ? '' : show(x.value, x.kind)}{x.unit && <span className="text-[13px] font-semibold"> {w(x.unit)}</span>}</span>
        </>
      )
      const cls = 'flex min-h-[52px] items-center gap-3 py-1.5'
      return <li key={x.id}>{x.to ? <Link to={x.to} className={cls}>{body}</Link> : <div className={cls}>{body}</div>}</li>
    })}</ul>
  )
}

function BarList({ items, kind }: { items: BarItem[]; kind: Kind }) {
  const w = useWord()
  const top = Math.max(1, ...items.map((b) => b.value))
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-2.5">{items.map((b, i) => {
      const row = (
        <>
          <span className="flex items-baseline justify-between gap-3 text-[15px] leading-5"><b className="min-w-0 truncate font-semibold text-text">{w(b.label)}</b><span className="shrink-0 font-semibold text-text">{show(b.value, kind)}</span></span>
          <span className="mt-1 block h-1.5 rounded-full bg-surface2"><span className="bar-grow block h-1.5 rounded-full bg-primary" style={{ width: `${Math.max(2, (b.value / top) * 100)}%`, animationDelay: `${i * 60}ms` }} /></span>
        </>
      )
      return <li key={b.id ?? b.label}>{b.to ? <Link to={b.to} className="block">{row}</Link> : row}</li>
    })}</ul>
  )
}

/** The same figures as another chart, only where both make sense. */
function Switch({ value, options, onPick }: { value: string; options: [string, string][]; onPick: (v: string) => void }) {
  const w = useWord()
  return <div role="group" aria-label="Chart type" className="mb-1 flex justify-end gap-3">{options.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onPick(k)} className={clsx('min-h-9 border-b-2 px-1 text-[14px] font-semibold', value === k ? 'border-primary text-primary' : 'border-transparent text-muted')}>{w(l)}</button>)}</div>
}

function TrendPart({ t, price }: { t: NonNullable<Report['trend']>; price: boolean }) {
  const [as, setAs] = useState<string>(t.chart ?? 'bar')
  return (
    <>
      {!price && <Switch value={as} options={[['bar', 'Bars'], ['line', 'Line']]} onPick={setAs} />}
      <Suspense fallback={<div className="h-36" />}><TrendChart points={t.points} money={t.kind === 'money'} line={price || as === 'line'} title={t.title} /></Suspense>
    </>
  )
}

function BarsPart({ b, all }: { b: NonNullable<Report['bars']>; all: boolean }) {
  const [as, setAs] = useState<string>(b.chart ?? 'bar')
  const pie = !!b.total && b.items.length > 1
  return (
    <>
      {pie && !all && <Switch value={as} options={[['bar', 'Bars'], ['pie', 'Pie']]} onPick={setAs} />}
      {pie && !all && as === 'pie' ? <Suspense fallback={<div className="h-32" />}><SharePie items={b.items} total={b.total!} title={b.title} show={(v) => show(v, b.kind)} /></Suspense> : <BarList items={all ? b.items : b.items.slice(0, 4)} kind={b.kind} />}
    </>
  )
}

/** Today, Week, Month or chosen days: asks the server for the same answer again. No AI is used. */
function DateRow({ dates, busy, onPick }: { dates: NonNullable<Report['dates']>; busy: boolean; onPick: (a: Record<string, string>) => void }) {
  const w = useWord()
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState(dates.from)
  const [to, setTo] = useState(dates.to)
  const known = DATES.some(([k]) => k === dates.key)
  const cls = (on: boolean) => clsx('min-h-11 min-w-0 rounded-full border px-1 text-[14px] font-semibold whitespace-nowrap', on ? 'border-primary bg-primary-soft text-primary' : 'border-border text-text')
  return (
    <div role="group" aria-label="Days" aria-busy={busy} className={clsx('grid grid-cols-[1fr_1fr_1fr_1.45fr] gap-1.5 tablet:max-w-md', busy && 'opacity-60')} data-testid="report-dates">
      {DATES.map(([k, l]) => <button key={k} type="button" disabled={busy} aria-pressed={dates.key === k} onClick={() => onPick({ period: k })} className={cls(dates.key === k)}>{w(l)}</button>)}
      <button type="button" disabled={busy} aria-pressed={!known} onClick={() => { setFrom(dates.from); setTo(dates.to); setOpen(true) }} className={cls(!known)}>{w('Choose days')}</button>
      {open && (
        <Sheet open onClose={() => setOpen(false)} title={w('Choose days')}>
          <div className="grid gap-4 pb-4">
            <div className="grid grid-cols-2 gap-3"><Input label={w('From')} type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /><Input label={w('To')} type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div>
            <Button disabled={!from || !to || to < from} onClick={() => { setOpen(false); onPick({ date_from: from, date_to: to }) }}>{w('Show')}</Button>
          </div>
        </Sheet>
      )}
    </div>
  )
}

type Part = { key: string; tab: string; title: string; count: number; more: number; fits: number; draw: (all: boolean) => React.ReactNode }

function partsOf(r: Report): Part[] {
  const out: Part[] = []
  const t = r.trend, b = r.bars
  if (t && t.points.length > 1) out.push({ key: 'trend', tab: 'Chart', title: t.title, count: 0, more: 0, fits: 0, draw: () => <TrendPart t={t} price={r.topic === 'item' || r.topic === 'prices'} /> })
  if (b && b.items.length > 0) out.push({ key: 'bars', tab: b.tab ?? b.title, title: b.title, count: b.items.length, more: 0, fits: 4, draw: (all) => <BarsPart b={b} all={all} /> })
  const fits = r.topic === 'lists' ? 8 : 3 // "list them" wants the names at once
  const list = (key: string, title: string, rows: Row[] | undefined, more = 0) => { if (rows?.length) out.push({ key, tab: title, title, count: rows.length, more, fits, draw: (all) => <RowList rows={all ? rows : rows.slice(0, fits)} /> }) }
  list('rows', r.rows_title ?? r.title, r.rows, r.more)
  list('bills', 'Bills', r.bills, r.bills_more)
  return out
}

/** `folded` = an older answer: one line, opens again with a tap, so the chat stays short. */
export function ReportBlocks({ report, said, onRead, folded = false }: { report: Report; said?: string; onRead?: (text: string) => void; folded?: boolean }) {
  const id = useId()
  const bid = useSession((s) => s.business?.id)
  const [other, setOther] = useState<Report | null>(null) // the same question for other days
  const [busy, setBusy] = useState(false)
  const r = other ?? report
  const parts = partsOf(r)
  const [tab, setTab] = useState<string>(r.open ?? parts[0]?.key ?? '')
  const [all, setAll] = useState(false)
  const [reopened, setReopened] = useState(false)
  const chosen = useGuide((s) => s.lang)
  const lang: Lang = chosen === 'ml' || hasMalayalam(said ?? '') ? 'ml' : 'en'
  const w = (x: string) => word(x, lang)
  const now = parts.find((x) => x.key === tab) ?? parts[0]
  const text = other ? other.say[lang] : said || r.say?.[lang] || r.say?.en || ''
  const otherDays = async (when: Record<string, string>) => {
    setBusy(true)
    try {
      const { result } = await api<{ result: Report }>(bizPath(bid!, '/agent/tools/report/call'), { method: 'POST', body: { args: { ...r.again, ...when } } })
      setOther(result)
    } catch { toast.error(w('Could not load these days. Try again.')) } finally { setBusy(false) }
  }
  const names = [r.title, ...(r.rows ?? []).map((x) => x.title), ...(r.bars?.items ?? []).map((x) => x.label)]
  const rest = now ? Math.max(0, now.count - now.fits) + now.more : 0
  const share = async () => {
    const lines = [`${w(r.title)}${r.period ? ` (${w(r.period)})` : ''}`, text, ...(r.metrics ?? []).map((m) => `${w(m.label)}: ${show(m.value, m.kind)}${m.unit ? ` ${w(m.unit)}` : ''}`), ...(r.rows ?? []).map((x) => `${w(x.title)}: ${x.text ? w(x.text) : x.value == null ? '' : show(x.value, x.kind)}${x.unit ? ` ${w(x.unit)}` : ''}`)]
    try {
      if (navigator.share) await navigator.share({ title: r.title, text: lines.join('\n') })
      else { await navigator.clipboard.writeText(lines.join('\n')); toast.success('Copied. Paste it anywhere.') }
    } catch { /* closed the share box */ }
  }
  if (folded && !reopened) {
    const m = r.metrics?.[0]
    return (
      <button type="button" onClick={() => setReopened(true)} aria-label={`Open ${r.title} again`} data-testid="report-folded" className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 text-left">
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-text">{w(r.title)}{r.period && <span className="font-normal text-muted"> · {w(r.period)}</span>}</span>
        {m && <span className="shrink-0 text-[15px] font-bold text-text">{show(m.value, m.kind)}{m.unit ? ` ${w(m.unit)}` : ''}</span>}
        <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
      </button>
    )
  }
  return (
    <Words.Provider value={lang}>
    <section data-testid="report" lang={lang} data-topic={r.topic} aria-label={r.title} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-2xl border border-border bg-card p-4 pop-in">
      <div>
        <h2 className="flex flex-wrap items-baseline gap-x-2 text-[17px] leading-6 font-bold text-text">{w(r.title)}{r.period && <span className="text-[13px] font-medium text-muted">{w(r.period)}</span>}</h2>
        <p className="pt-1 text-base leading-7 text-text" data-testid="report-say"><Marked text={text} names={names} /></p>
        {r.source && <Link to={r.source.to} data-testid="report-source" className="inline-flex min-h-9 items-center text-[14px] font-medium text-muted underline decoration-border underline-offset-4">{lang === 'ml' ? `നിങ്ങളുടെ ബില്ലിൽ നിന്ന്, ${dayOf(r.source.date)}` : `From your bills, ${dayOf(r.source.date)}`}</Link>}
      </div>

      {!!r.steps?.length && <ol className="grid gap-2" data-testid="report-steps">{r.steps.map((x, i) => <li key={x.en} className="flex gap-3 text-base leading-6 text-text"><b className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-[14px] text-primary">{i + 1}</b><span className="min-w-0 pt-0.5">{x[lang]}</span></li>)}</ol>}

      {bid && r.dates && r.again && <DateRow dates={r.dates} busy={busy} onPick={(a) => void otherDays(a)} />}

      {r.metrics?.length > 0 && <dl className="flex flex-wrap justify-between gap-x-4 gap-y-2 border-y border-border py-2.5 tablet:justify-start tablet:gap-x-12" data-testid="report-metrics">{r.metrics.map((m) => <Figure key={m.label} m={m} />)}</dl>}

      {!!r.calls?.length && <div className="grid grid-cols-[minmax(0,1fr)] gap-2 tablet:grid-cols-2" data-testid="report-calls">{r.calls.map((c) => <CallButton key={c.id} wide role={c.role} person={c} />)}</div>}

      {parts.length > 1 && (
        <div role="tablist" aria-label="Parts of this report" className="grid auto-cols-fr grid-flow-col rounded-xl bg-surface2 p-1" data-testid="report-tabs">
          {parts.map((x) => <button key={x.key} type="button" role="tab" id={`${id}-${x.key}`} aria-controls={`${id}-panel`} aria-selected={x === now} onClick={() => setTab(x.key)} className={clsx('min-h-9 min-w-0 truncate rounded-lg px-1 text-[14px] font-semibold', x === now ? 'bg-card text-primary shadow-sm' : 'text-text')}>{w(x.tab)}</button>)}
        </div>
      )}

      {now && (
        <div key={`${r.period}-${now.key}`} id={`${id}-panel`} role={parts.length > 1 ? 'tabpanel' : undefined} aria-labelledby={parts.length > 1 ? `${id}-${now.key}` : undefined} data-testid={`report-${now.key}`} className={parts.length > 1 ? 'min-h-[156px]' : undefined}>
          {now.draw(false)}
        </div>
      )}

      <div className="flex items-center gap-1">
        {r.action && <Link to={r.action.to} data-testid="report-action" className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-primary px-4 text-[15px] font-semibold whitespace-nowrap text-white active:bg-primary-pressed">{w(r.action.label)}</Link>}
        {now && rest > 0 && <button type="button" onClick={() => setAll(true)} data-testid="report-all" className="min-h-11 rounded-xl px-3 text-[15px] font-semibold whitespace-nowrap text-link">{lang === 'ml' ? `എല്ലാം (${now.count + now.more})` : `See all ${now.count + now.more}`}</button>}
        <span className="flex-1" />
        {onRead && <button type="button" onClick={() => onRead(text)} aria-label="Read aloud" className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface2"><Volume2 className="size-5" aria-hidden /></button>}
        <button type="button" onClick={() => void share()} aria-label="Share" className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface2"><Share2 className="size-5" aria-hidden /></button>
      </div>

      {now && all && (
        <Sheet open onClose={() => setAll(false)} title={w(now.title)}>
          <div className="pb-4">
            {now.draw(true)}
            {now.more > 0 && <p className="pt-3 text-sm text-muted">{lang === 'ml' ? `ഇനി ${now.more} കൂടി.` : `${now.more} more.`} {r.action && <Link to={now.key === 'bills' ? '/purchase' : r.action.to} className="font-semibold text-link">{w('Open the full list')}</Link>}</p>}
          </div>
        </Sheet>
      )}
    </section>
    </Words.Provider>
  )
}
