/** AI cost of the last 30 days as columns: voice, questions and photos. Tap a day, or use the arrows, to see its parts and who used it. */
import { clsx } from 'clsx'
import { useState, type PointerEvent } from 'react'
import { Card } from '@/ui'
import { ChevronLeft, ChevronRight } from '@/ui/icons'

export interface DayUse { day: string; voice: number; questions: number; photos: number; people: Record<string, number> }
const PARTS = [['voice', 'Voice', '#0077c8'], ['questions', 'Questions', '#d95a1e'], ['photos', 'Photos', '#12936a']] as const // checked for colour blindness, in this order
export const rs = (v: number) => (v > 0 && v < 1 ? 'under ₹1' : `₹${Math.round(v).toLocaleString('en-IN')}`)
export const total = (d: DayUse) => d.voice + d.questions + d.photos
const name = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })

export function UsageDays({ days, people }: { days: DayUse[]; people: { id: string; name: string }[] }) {
  const [at, setAt] = useState(days.length - 1)
  const d = days[at]
  if (!d) return null
  const top = Math.max(1, ...days.map(total))
  const sum = days.reduce((a, x) => a + total(x), 0)
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect()
    setAt(Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - b.left) / b.width) * days.length))))
  }
  const who = Object.entries(d.people).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([id, v]) => [people.find((p) => p.id === id)?.name ?? 'Someone who left', v] as const)
  const step = (by: number, label: string, Icon: typeof ChevronLeft) => {
    const to = at + by
    return <button type="button" aria-label={label} disabled={!days[to]} onClick={() => setAt(to)} className="grid size-11 shrink-0 place-items-center rounded-full bg-surface2 text-text disabled:opacity-40"><Icon className="size-5" aria-hidden /></button>
  }
  return (
    <Card className="grid gap-3 p-4" data-testid="ai-days">
      <div className="flex items-baseline justify-between gap-3"><h2 className="text-[15px] font-semibold text-body">Cost for each day</h2><p className="text-[15px] whitespace-nowrap text-body">30 days: <b className="text-text">{rs(sum)}</b></p></div>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <div className="flex h-32 flex-col justify-between text-right text-xs text-muted" aria-hidden><span>{rs(top)}</span><span>₹0</span></div>
        <div role="img" aria-label={`AI cost of the last ${days.length} days. Highest ${rs(Math.max(...days.map(total)))}. Shown now: ${name(d.day)}, ${rs(total(d))}.`} onPointerDown={pick} onPointerMove={(e) => { if (e.buttons || e.pointerType === 'mouse') pick(e) }} className="flex h-32 cursor-pointer touch-pan-y items-end border-b border-border">
          {days.map((x, i) => (
            <div key={x.day} className={clsx('flex h-full min-w-0 flex-1 flex-col-reverse items-stretch gap-0.5 rounded-t-sm px-px', i === at && 'bg-primary-soft')}>
              {PARTS.map(([k, , fill]) => x[k] > 0 && <span key={k} className="mx-auto w-full max-w-4 shrink-0 last:rounded-t" style={{ height: `max(2px, ${(x[k] / top) * 94}%)`, background: fill }} />)}
            </div>
          ))}
        </div>
        <span /><div className="flex justify-between pt-1 text-xs text-muted" aria-hidden><span>{name(days[0]!.day)}</span><span>Today</span></div>
      </div>
      <div className="flex items-center gap-2">
        {step(-1, 'Day before', ChevronLeft)}
        <p className="min-w-0 flex-1 text-center text-[17px] font-bold text-text" aria-live="polite">{at === days.length - 1 ? 'Today' : name(d.day)}: {rs(total(d))}</p>
        {step(1, 'Day after', ChevronRight)}
      </div>
      <div data-testid="ai-day" className="grid gap-2 text-[15px]">
        <dl className="grid grid-cols-3 gap-2">{PARTS.map(([k, label, fill]) => <div key={k}><dt className="flex items-center gap-1.5 text-muted"><span className="size-2.5 shrink-0 rounded-sm" style={{ background: fill }} aria-hidden />{label}</dt><dd className="font-semibold text-text">{rs(d[k])}</dd></div>)}</dl>
        {who.length ? <ul className="border-t border-border pt-1">{who.map(([n, v]) => <li key={n} className="flex justify-between gap-3 py-1"><span className="min-w-0 break-words text-text">{n}</span><span className="font-semibold whitespace-nowrap text-text">{rs(v)}</span></li>)}</ul> : total(d) === 0 && <p className="text-muted">Nothing used</p>}
      </div>
    </Card>
  )
}
