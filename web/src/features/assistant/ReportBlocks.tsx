/** One answer drawn as a small report. Every number, word and comparison comes finished from the server; this file only lays it out. */
import { clsx } from 'clsx'
import { ArrowDown, ArrowUp, ChevronRight, Share2, Volume2 } from '@/ui/icons'
import { lazy, Suspense } from 'react'
import { Link } from 'react-router'
import { formatMoney, formatQty, toast } from '@/ui'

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
  bars?: { title: string; kind: Kind; items: BarItem[] }
  rows?: Row[]
  rows_title?: string
  more?: number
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

function Tile({ m }: { m: Metric }) {
  const up = (m.change ?? 0) > 0
  return (
    <div className="min-w-0 rounded-xl bg-surface2 px-3 py-2.5">
      <dt className="truncate text-[13px] font-medium text-muted">{m.label}</dt>
      <dd className={clsx('text-[22px] leading-7 font-bold break-words', m.tone ? INK[m.tone] : 'text-text')}>
        {show(m.value, m.kind)}{m.unit && <span className="text-sm font-semibold"> {m.unit}</span>}
      </dd>
      {m.change != null && (
        <dd className="flex items-center gap-0.5 text-[13px] font-semibold text-text">
          {m.change === 0 ? 'Same as before' : <>{up ? <ArrowUp className="size-3.5" aria-hidden /> : <ArrowDown className="size-3.5" aria-hidden />}{formatQty(Math.abs(m.change))}% {up ? 'more' : 'less'}</>}
        </dd>
      )}
      {m.hint && <dd className="truncate text-[13px] text-muted">{m.hint}</dd>}
    </div>
  )
}

const H = ({ children }: { children: string }) => <h3 className="pb-1.5 text-[13px] font-semibold text-muted">{children}</h3>

export function ReportBlocks({ report: r, said, onRead }: { report: Report; said?: string; onRead?: () => void }) {
  const text = said || r.say?.en || ''
  const names = [r.title, ...(r.rows ?? []).map((x) => x.title), ...(r.bars?.items ?? []).map((x) => x.label)]
  const top = Math.max(1, ...(r.bars?.items ?? []).map((b) => b.value))
  const share = async () => {
    const lines = [`${r.title}${r.period ? ` (${r.period})` : ''}`, text, ...(r.metrics ?? []).map((m) => `${m.label}: ${show(m.value, m.kind)}${m.unit ? ` ${m.unit}` : ''}`), ...(r.rows ?? []).map((x) => `${x.title}: ${show(x.value, x.kind)}${x.unit ? ` ${x.unit}` : ''}`)]
    try {
      if (navigator.share) await navigator.share({ title: r.title, text: lines.join('\n') })
      else { await navigator.clipboard.writeText(lines.join('\n')); toast.success('Copied. Paste it anywhere.') }
    } catch { /* closed the share box */ }
  }
  return (
    <section data-testid="report" data-topic={r.topic} aria-label={r.title} className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-2xl border border-border bg-card p-4 pop-in">
      <div>
        <div className="flex items-center gap-1">
          <h2 className="min-w-0 flex-1 text-[13px] font-semibold text-muted">{r.title}{r.period ? ` · ${r.period}` : ''}</h2>
          {onRead && <button type="button" onClick={onRead} aria-label="Read aloud" className="-my-2 grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface2"><Volume2 className="size-5" aria-hidden /></button>}
          <button type="button" onClick={() => void share()} aria-label="Share" className="-my-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface2"><Share2 className="size-5" aria-hidden /></button>
        </div>
        <p className="pt-1 text-[17px] leading-7 text-text" data-testid="report-say"><Highlight text={text} names={names} /></p>
      </div>

      {r.metrics?.length > 0 && (
        <dl className={clsx('grid gap-2', r.metrics.length === 1 ? 'grid-cols-1' : r.metrics.length === 3 ? 'grid-cols-2 tablet:grid-cols-3 [&>:first-child]:max-tablet:col-span-2' : 'grid-cols-2 tablet:grid-cols-4')} data-testid="report-metrics">
          {r.metrics.map((m) => <Tile key={m.label} m={m} />)}
        </dl>
      )}

      {r.trend && r.trend.points.length > 1 && (
        <div data-testid="report-trend"><H>{r.trend.title}</H>
          <Suspense fallback={<div className="h-36" />}><TrendChart points={r.trend.points} money={r.trend.kind === 'money'} line={r.topic === 'item' || r.topic === 'prices'} title={r.trend.title} /></Suspense>
        </div>
      )}

      {r.bars && r.bars.items.length > 0 && (
        <div data-testid="report-bars"><H>{r.bars.title}</H>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">{r.bars.items.map((b, i) => {
            const row = (
              <>
                <span className="flex items-baseline justify-between gap-3 text-[15px]"><b className="min-w-0 truncate font-semibold text-text">{b.label}</b><span className="shrink-0 font-semibold text-text">{show(b.value, r.bars!.kind)}</span></span>
                <span className="mt-1.5 block h-2 rounded-full bg-surface2"><span className="bar-grow block h-2 rounded-full bg-primary" style={{ width: `${Math.max(2, (b.value / top) * 100)}%`, animationDelay: `${i * 60}ms` }} /></span>
              </>
            )
            return <li key={b.id ?? b.label}>{b.to ? <Link to={b.to} className="block">{row}</Link> : row}</li>
          })}</ul>
        </div>
      )}

      {r.rows && r.rows.length > 0 && (
        <div data-testid="report-rows">{r.rows_title && <H>{r.rows_title}</H>}
          <ul className="divide-y divide-border">{r.rows.map((x) => {
            const tone = x.tone ?? 'info'
            const body = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><b className="min-w-0 truncate text-[15px] font-semibold text-text">{x.title}</b>{x.status && <span className={clsx('shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold', CHIP[tone])}>{x.status}</span>}</span>
                  {x.sub && <span className="block text-sm text-muted">{x.sub}</span>}
                  {x.max ? <span className="mt-1.5 block h-1.5 max-w-64 rounded-full bg-surface2" aria-hidden><span className={clsx('bar-grow block h-1.5 rounded-full', FILL[tone])} style={{ width: `${Math.max(2, Math.min(100, (x.value / x.max) * 100))}%` }} /></span> : null}
                </span>
                <span className={clsx('shrink-0 text-right text-base font-bold', tone === 'bad' ? 'text-error' : 'text-text')}>{show(x.value, x.kind)}{x.unit && <span className="text-sm font-semibold"> {x.unit}</span>}</span>
                {x.to && <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />}
              </>
            )
            return <li key={x.id}>{x.to ? <Link to={x.to} className="flex min-h-14 items-center gap-3 py-2.5">{body}</Link> : <div className="flex min-h-14 items-center gap-3 py-2.5">{body}</div>}</li>
          })}</ul>
          {!!r.more && <p className="pt-1 text-sm text-muted">and {r.more} more</p>}
        </div>
      )}

      {r.action && <Link to={r.action.to} data-testid="report-action" className="inline-flex min-h-12 items-center justify-center gap-1 justify-self-start rounded-xl bg-primary px-5 text-[15px] font-semibold text-white active:bg-primary-pressed">{r.action.label}<ChevronRight className="size-4" aria-hidden /></Link>}
    </section>
  )
}
