/** The last purchase of this item, in three short lines: when, how much, from whom. "More" shows the last five. */
import { clsx } from 'clsx'
import { useState } from 'react'
import { formatQty } from '@/ui'
import { ChevronDown } from '@/ui/icons'
import { CallButton } from './CallButton'
import { rupees, shortDate, unitWord, type Buy, type Memory, type TypeMemory } from './learning'

const each = (b: { buy?: number | null }) => (b.buy ? rupees(b.buy) : '')
export const receivedWord = (b: Buy) => (b.received ? `Received ${shortDate(b.received)}` : 'On the way')

/** The one thing most worth knowing besides the last bill. */
export function tipLine(m: Memory, supplierId?: string | null): string {
  if (m.cheaper?.supplier) return `${m.cheaper.supplier.name} gave ${rupees(m.cheaper.buy)} on ${shortDate(m.cheaper.booked)}`
  const u = m.usual
  if (!u.learning && u.supplier && u.supplier.id !== (supplierId ?? m.last?.supplier?.id)) return `Usually from ${u.supplier.name}`
  return ''
}
/** "₹60 above usual" for a price typed now, or nothing when it is inside the usual range or cannot be compared. */
export function rateWord(m: Memory | undefined, price: number | null, unit: string, kg: number | null): string {
  const p = m?.usual.price
  if (!p || !price || p.unit !== unit.trim().toLowerCase() || (m!.last?.kg ?? null) !== (kg ?? null)) return ''
  if (price > p.high + 0.005) return `${rupees(price - p.high)} above usual`
  if (price < p.low - 0.005) return `${rupees(p.low - price)} below usual`
  return ''
}

export function LastTime({ memory: m, supplierId, group, typeName, folded = false }: { memory: Memory; supplierId?: string | null; group?: TypeMemory; typeName?: string; folded?: boolean }) {
  const [open, setOpen] = useState(() => !folded && window.innerHeight >= 780) // on a short phone one line, so the price fields stay in view
  const [more, setMore] = useState(false)
  const b = m.last
  if (!b) {
    const who = group?.suppliers[0]
    if (!who) return null
    return <p data-testid="last-time-new" className="rounded-2xl bg-primary-soft px-3.5 py-2.5 text-[15px] leading-5 text-text">First time buying this. {typeName || 'This kind'} is usually from <b>{who.name}</b>{group?.unit ? `, in ${unitWord(2, group.unit)}` : ''}.</p>
  }
  const qty = `${formatQty(b.qty)} ${unitWord(b.qty, b.unit)}`
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} data-testid="last-time-open" className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-primary-soft px-3 text-left text-[15px] leading-5 text-text">
        <span className="min-w-0 flex-1"><b className="font-semibold">Last {b.buy ? `${rupees(b.buy)} a ${b.unit}` : qty}</b>{b.buy ? `, ${qty}` : b.supplier ? `, ${b.supplier.name}` : ''}, {shortDate(b.booked)}</span><ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
      </button>
    )
  }
  const p = m.usual.price
  const range = p ? (p.low === p.high ? `Usual ${rupees(p.low)}` : `Usual ${rupees(p.low)} to ${rupees(p.high)}`) + (p.way === 'up' ? ', going up' : p.way === 'down' ? ', coming down' : '') : ''
  const tip = tipLine(m, supplierId)
  const facts: [string, string][] = [...(b.buy ? [[`Buy / ${b.unit}`, rupees(b.buy)] as [string, string]] : []), ...(b.sell ? [[`Sell / ${b.unit}`, rupees(b.sell)] as [string, string]] : []), ['Quantity', qty]]
  return (
    <section aria-label="Last time" data-testid="last-time" className="grid grid-cols-[minmax(0,1fr)] gap-1.5 rounded-2xl bg-primary-soft px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 text-sm leading-5 text-body"><span className="whitespace-nowrap">Booked {shortDate(b.booked)}</span> · <span className="whitespace-nowrap">{receivedWord(b)}</span></p>
        {m.recent.length > 1 && <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} data-testid="last-time-more" className="-my-1 inline-flex min-h-10 shrink-0 items-center gap-1 text-sm font-semibold text-link">{more ? 'Less' : 'More'}<ChevronDown className={clsx('size-4 transition-transform', more && 'rotate-180')} aria-hidden /></button>}
      </div>
      <dl className="flex justify-between gap-3">{facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs leading-4 text-muted">{k}</dt><dd className="text-[17px] leading-6 font-bold whitespace-nowrap text-text">{v}</dd></div>)}</dl>
      {(b.supplier || b.broker) && <div className={clsx('grid gap-2 pt-0.5', b.supplier && b.broker && 'grid-cols-2')}>{b.supplier && <CallButton wide role="Supplier" person={b.supplier} />}{b.broker && <CallButton wide role="Broker" person={b.broker} />}</div>}
      {(tip || range) && <p className="text-sm leading-5 text-body" data-testid="last-time-usual">{tip ? <b className="font-semibold text-text">{tip}</b> : range}</p>}
      {more && (
        <div className="border-t border-primary-soft2 pt-1.5" data-testid="last-time-list">
          {tip && range && <p className="pb-1 text-sm text-body">{range}</p>}
          <ul className="divide-y divide-primary-soft2">{m.recent.map((r, i) => (
            <li key={r.purchase_id + i} className="flex items-baseline gap-3 py-1.5 text-[15px] leading-5 text-text">
              <span className="w-24 shrink-0 text-sm text-body">{shortDate(r.booked)}</span><span className="min-w-0 flex-1 truncate">{r.supplier?.name}</span>
              <span className="shrink-0 whitespace-nowrap">{formatQty(r.qty)} {unitWord(r.qty, r.unit)}</span>{r.buy ? <b className="shrink-0 whitespace-nowrap">{each(r)}</b> : null}
            </li>))}</ul>
          <p className="pt-1 text-sm text-muted">{m.usual.learning ? `Still learning: ${m.usual.bills} of ${m.usual.need ?? 5} bills.` : m.usual.every_days ? `Bought about every ${m.usual.every_days} days.` : `Learned from ${m.usual.bills} bills.`}</p>
        </div>
      )}
    </section>
  )
}
