/** One answer drawn as a small report. Every number, word and comparison comes finished from the server; this file only lays it out.
 * It always fits one phone screen: the parts share one place behind small tabs, and long lists open full screen. */
import { clsx } from 'clsx'
import { ArrowDown, ArrowUp, ChevronRight, Share2, Volume2 } from '@/ui/icons'
import { lazy, Suspense, useId, useState } from 'react'
import { Link } from 'react-router'
import { CallButton } from '@/features/learning/CallButton'
import { formatMoney, formatQty, Sheet, toast } from '@/ui'

type Kind = 'money' | 'count' | 'qty'
type Tone = 'good' | 'warn' | 'bad' | 'info'
interface Metric { label: string; value: number; kind: Kind; unit?: string; tone?: Tone; change?: number; was?: number; hint?: string }
interface BarItem { id?: string | null; label: string; value: number; to?: string }
interface Row { id: string; title: string; sub?: string; value: number; unit?: string; kind: Kind; tone?: Tone; status?: string | null; max?: number; to?: string }
export interface Report {
  topic: string
  title: string
  period?: string
  say: { en: string; ml: string }
  metrics: Metric[]
  trend?: { title: string; kind: Kind; points: { label: string; value: number }[] }
  bars?: { title: string; tab?: string; kind: Kind; items: BarItem[] }
  rows?: Row[]
  rows_title?: string
  more?: number
  bills?: Row[]
  bills_more?: number
  /** the part to show first */
  open?: 'bills'
  /** people to ring, with a Call button */
  calls?: { role: 'Supplier' | 'Broker'; id: string; name: string; phone: string | null }[]
  action?: { label: string; to: string }
}

const TrendChart = lazy(() => import('./TrendChart'))
const INK: Record<Tone, string> = { good: 'text-success', warn: 'text-warning', bad: 'text-error', info: 'text-text' }
const FILL: Record<Tone, string> = { good: 'bg-success', warn: 'bg-accent', bad: 'bg-error', info: 'bg-primary' }
const CHIP: Record<Tone, string> = { good: 'bg-success-bg text-success', warn: 'bg-warning-bg text-warning', bad: 'bg-error-bg text-error', info: 'bg-surface2 text-text' }
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const show = (v: number, kind: Kind) => (kind === 'money' ? (Math.abs(v) >= 1000 ? rupees.format(v) : formatMoney(v)) : formatQty(v))

/** Item names and figures in bold, so the important part is seen first. */
export function Highlight({ text, names }: { text: string; names: string[] }) {
  const esc = names.filter((n) => n.length > 1).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const re = new RegExp(`(${[...esc, '₹?\\d[\\d,]*(?:\\.\\d+)?%?(?: (?:bags?|boxes|box|tins?|pieces?|kg|days?)\\b)?'].join('|')})`, 'g')
  return <>{text.split(re).map((p, i) => (i % 2 ? <b key={i} className="font-bold text-text">{p}</b> : p))}</>
}

function Figure({ m }: { m: Metric }) {
  const up = (m.change ?? 0) > 0
  return (
    <div className="min-w-0">
      <dt className="truncate text-[13px] text-muted">{m.label}</dt>
      <dd className={clsx('text-lg leading-6 font-bold whitespace-nowrap', m.tone ? INK[m.tone] : 'text-text')}>{show(m.value, m.kind)}{m.unit && <span className="text-[13px] font-semibold"> {m.unit}</span>}</dd>
      {m.change != null && (
        <dd className="flex items-center text-[13px] font-semibold text-text">
          {m.change === 0 ? 'Same as before' : <>{up ? <ArrowUp className="size-3.5" aria-hidden /> : <ArrowDown className="size-3.5" aria-hidden />}{formatQty(Math.abs(m.change))}% {up ? 'more' : 'less'}</>}
        </dd>
      )}
      {m.hint && m.change == null && <dd className="truncate text-[13px] text-muted">{m.hint}</dd>}
    </div>
  )
}

function RowList({ rows }: { rows: Row[] }) {
  return (
    <ul className="divide-y divide-border">{rows.map((x) => {
      const tone = x.tone ?? 'info'
      const body = (
        <>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2"><b className="min-w-0 truncate text-[15px] font-semibold text-text">{x.title}</b>{x.status && <span className={clsx('shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold', CHIP[tone])}>{x.status}</span>}</span>
            {x.sub && <span className="block truncate text-[13px] text-muted">{x.sub}</span>}
            {x.max ? <span className="mt-1 block h-1 max-w-64 rounded-full bg-surface2" aria-hidden><span className={clsx('bar-grow block h-1 rounded-full', FILL[tone])} style={{ width: `${Math.max(2, Math.min(100, (x.value / x.max) * 100))}%` }} /></span> : null}
          </span>
          <span className={clsx('shrink-0 text-right text-[15px] font-bold', tone === 'bad' ? 'text-error' : 'text-text')}>{show(x.value, x.kind)}{x.unit && <span className="text-[13px] font-semibold"> {x.unit}</span>}</span>
        </>
      )
      const cls = 'flex min-h-[52px] items-center gap-3 py-1.5'
      return <li key={x.id}>{x.to ? <Link to={x.to} className={cls}>{body}</Link> : <div className={cls}>{body}</div>}</li>
    })}</ul>
  )
}

function BarList({ items, kind }: { items: BarItem[]; kind: Kind }) {
  const top = Math.max(1, ...items.map((b) => b.value))
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-2.5">{items.map((b, i) => {
      const row = (
        <>
          <span className="flex items-baseline justify-between gap-3 text-[15px] leading-5"><b className="min-w-0 truncate font-semibold text-text">{b.label}</b><span className="shrink-0 font-semibold text-text">{show(b.value, kind)}</span></span>
          <span className="mt-1 block h-1.5 rounded-full bg-surface2"><span className="bar-grow block h-1.5 rounded-full bg-primary" style={{ width: `${Math.max(2, (b.value / top) * 100)}%`, animationDelay: `${i * 60}ms` }} /></span>
        </>
      )
      return <li key={b.id ?? b.label}>{b.to ? <Link to={b.to} className="block">{row}</Link> : row}</li>
    })}</ul>
  )
}

type Part = { key: string; tab: string; title: string; count: number; more: number; fits: number; draw: (all: boolean) => React.ReactNode }

function partsOf(r: Report): Part[] {
  const out: Part[] = []
  const t = r.trend, b = r.bars
  if (t && t.points.length > 1) out.push({ key: 'trend', tab: 'Chart', title: t.title, count: 0, more: 0, fits: 0, draw: () => <Suspense fallback={<div className="h-36" />}><TrendChart points={t.points} money={t.kind === 'money'} line={r.topic === 'item' || r.topic === 'prices'} title={t.title} /></Suspense> })
  if (b && b.items.length > 0) out.push({ key: 'bars', tab: b.tab ?? b.title, title: b.title, count: b.items.length, more: 0, fits: 4, draw: (all) => <BarList items={all ? b.items : b.items.slice(0, 4)} kind={b.kind} /> })
  const list = (key: string, title: string, rows: Row[] | undefined, more = 0) => { if (rows?.length) out.push({ key, tab: title, title, count: rows.length, more, fits: 3, draw: (all) => <RowList rows={all ? rows : rows.slice(0, 3)} /> }) }
  list('rows', r.rows_title ?? r.title, r.rows, r.more)
  list('bills', 'Bills', r.bills, r.bills_more)
  return out
}

/** `folded` = an older answer: one line, opens again with a tap, so the chat stays short. */
export function ReportBlocks({ report: r, said, onRead, folded = false }: { report: Report; said?: string; onRead?: () => void; folded?: boolean }) {
  const id = useId()
  const parts = partsOf(r)
  const [tab, setTab] = useState<string>(r.open ?? parts[0]?.key ?? '')
  const [all, setAll] = useState(false)
  const [reopened, setReopened] = useState(false)
  const now = parts.find((x) => x.key === tab) ?? parts[0]
  const text = said || r.say?.en || ''
  const names = [r.title, ...(r.rows ?? []).map((x) => x.title), ...(r.bars?.items ?? []).map((x) => x.label)]
  const rest = now ? Math.max(0, now.count - now.fits) + now.more : 0
  const share = async () => {
    const lines = [`${r.title}${r.period ? ` (${r.period})` : ''}`, text, ...(r.metrics ?? []).map((m) => `${m.label}: ${show(m.value, m.kind)}${m.unit ? ` ${m.unit}` : ''}`), ...(r.rows ?? []).map((x) => `${x.title}: ${show(x.value, x.kind)}${x.unit ? ` ${x.unit}` : ''}`)]
    try {
      if (navigator.share) await navigator.share({ title: r.title, text: lines.join('\n') })
      else { await navigator.clipboard.writeText(lines.join('\n')); toast.success('Copied. Paste it anywhere.') }
    } catch { /* closed the share box */ }
  }
  if (folded && !reopened) {
    const m = r.metrics?.[0]
    return (
      <button type="button" onClick={() => setReopened(true)} aria-label={`Open ${r.title} again`} data-testid="report-folded" className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 text-left">
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-text">{r.title}{r.period && <span className="font-normal text-muted"> · {r.period}</span>}</span>
        {m && <span className="shrink-0 text-[15px] font-bold text-text">{show(m.value, m.kind)}{m.unit ? ` ${m.unit}` : ''}</span>}
        <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
      </button>
    )
  }
  return (
    <section data-testid="report" data-topic={r.topic} aria-label={r.title} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-2xl border border-border bg-card p-4 pop-in">
      <div>
        <h2 className="truncate text-[13px] font-semibold text-muted">{r.title}{r.period ? ` · ${r.period}` : ''}</h2>
        <p className="pt-0.5 text-base leading-6 text-text" data-testid="report-say"><Highlight text={text} names={names} /></p>
      </div>

      {r.metrics?.length > 0 && <dl className="flex flex-wrap justify-between gap-x-4 gap-y-2 border-y border-border py-2.5 tablet:justify-start tablet:gap-x-12" data-testid="report-metrics">{r.metrics.map((m) => <Figure key={m.label} m={m} />)}</dl>}

      {!!r.calls?.length && <div className="grid grid-cols-[minmax(0,1fr)] gap-2 tablet:grid-cols-2" data-testid="report-calls">{r.calls.map((c) => <CallButton key={c.id} wide role={c.role} person={c} />)}</div>}

      {parts.length > 1 && (
        <div role="tablist" aria-label="Parts of this report" className="grid auto-cols-fr grid-flow-col rounded-xl bg-surface2 p-1" data-testid="report-tabs">
          {parts.map((x) => <button key={x.key} type="button" role="tab" id={`${id}-${x.key}`} aria-controls={`${id}-panel`} aria-selected={x === now} onClick={() => setTab(x.key)} className={clsx('min-h-9 min-w-0 truncate rounded-lg px-1 text-[14px] font-semibold', x === now ? 'bg-card text-primary shadow-sm' : 'text-text')}>{x.tab}</button>)}
        </div>
      )}

      {now && (
        <div id={`${id}-panel`} role={parts.length > 1 ? 'tabpanel' : undefined} aria-labelledby={parts.length > 1 ? `${id}-${now.key}` : undefined} data-testid={`report-${now.key}`} className={parts.length > 1 ? 'min-h-[156px]' : undefined}>
          {now.draw(false)}
        </div>
      )}

      <div className="flex items-center gap-1">
        {r.action && <Link to={r.action.to} data-testid="report-action" className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-primary px-4 text-[15px] font-semibold whitespace-nowrap text-white active:bg-primary-pressed">{r.action.label}</Link>}
        {now && rest > 0 && <button type="button" onClick={() => setAll(true)} data-testid="report-all" className="min-h-11 rounded-xl px-3 text-[15px] font-semibold whitespace-nowrap text-link">See all {now.count + now.more}</button>}
        <span className="flex-1" />
        {onRead && <button type="button" onClick={onRead} aria-label="Read aloud" className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface2"><Volume2 className="size-5" aria-hidden /></button>}
        <button type="button" onClick={() => void share()} aria-label="Share" className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface2"><Share2 className="size-5" aria-hidden /></button>
      </div>

      {now && all && (
        <Sheet open onClose={() => setAll(false)} title={now.title}>
          <div className="pb-4">
            {now.draw(true)}
            {now.more > 0 && <p className="pt-3 text-sm text-muted">{now.more} more. {r.action && <Link to={now.key === 'bills' ? '/purchase' : r.action.to} className="font-semibold text-link">Open the full list</Link>}</p>}
          </div>
        </Sheet>
      )}
    </section>
  )
}
