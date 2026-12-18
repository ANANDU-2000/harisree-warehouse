/** Period sheet (_openPeriodPicker / _pickCustomRange) + purchase_history_filters_sheet.dart */
import { CheckCircle2, Circle, Hourglass, Wallet, AlertTriangle, X } from 'lucide-react'
import { useState } from 'react'
import { Button, Input, Select, Sheet } from '@/ui'
import { addDays, startOfDay, toApiDate, type DateRange } from '@/state/analyticsRange'
import type { PackKindFilter } from '../domain/packDisplay'
import { useHistoryFilters } from '../state/historyFilters'

export type PeriodPreset = 'today' | 'week' | 'month' | 'year' | 'allTime' | 'custom'
const same = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime()

export function presetRange(p: Exclude<PeriodPreset, 'custom'>): DateRange {
  const today = startOfDay(new Date())
  return {
    today: { from: today, to: today },
    week: { from: addDays(today, -6), to: today },
    month: { from: addDays(today, -29), to: today },
    year: { from: new Date(today.getFullYear(), 0, 1), to: today },
    allTime: { from: new Date(2020, 0, 1), to: today },
  }[p]
}
export function inferPreset(r: DateRange): PeriodPreset {
  const today = startOfDay(new Date())
  for (const p of ['today', 'week', 'month', 'year', 'allTime'] as const) {
    const x = presetRange(p)
    if (same(r.from, x.from) && same(r.to, today)) return p
  }
  return 'custom'
}
const fromInput = (v: string) => { const [y, m, d] = v.split('-').map(Number); return y && m && d ? new Date(y, m - 1, d) : null }

export function PeriodSheet({ open, onClose, preset, range, onPreset, onCustom }: {
  open: boolean
  onClose: () => void
  preset: PeriodPreset
  range: DateRange
  onPreset: (p: Exclude<PeriodPreset, 'custom'>) => void
  onCustom: (r: DateRange) => void
}) {
  const [custom, setCustom] = useState(false)
  const [from, setFrom] = useState(toApiDate(range.from))
  const [to, setTo] = useState(toApiDate(range.to))
  const now = new Date()
  const min = `${now.getFullYear() - 5}-01-01`
  const max = `${now.getFullYear() + 1}-12-31`
  const close = () => { setCustom(false); onClose() }
  return (
    <Sheet open={open} onClose={close} title="Period">
      {!custom ? (
        <>
          <p className="mb-2 text-muted">Affects Purchases + Reports totals</p>
          <ul>
            {([['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year'], ['allTime', 'All time'], ['custom', 'Custom range']] as const).map(([k, label]) => (
              <li key={k}>
                <button type="button" className="flex min-h-14 w-full items-center gap-3 rounded-md px-2 text-left hover:bg-surface2"
                  onClick={() => {
                    if (k === 'custom') { setFrom(toApiDate(range.from)); setTo(toApiDate(range.to)); setCustom(true) }
                    else { onPreset(k); close() }
                  }}>
                  {preset === k ? <CheckCircle2 className="size-5 text-primary" aria-hidden /> : <Circle className="size-5 text-muted" aria-hidden />}
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="flex flex-col gap-3">
          <Input label="From" type="date" min={min} max={max} value={from} onChange={(e) => setFrom(e.target.value)} />
          <Input label="To" type="date" min={min} max={max} value={to} onChange={(e) => setTo(e.target.value)} />
          <Button block disabled={!fromInput(from) || !fromInput(to) || from > to}
            onClick={() => { onCustom({ from: fromInput(from)!, to: fromInput(to)! }); close() }}>Done</Button>
          <Button block variant="ghost" onClick={() => setCustom(false)}>Back</Button>
        </div>
      )}
    </Sheet>
  )
}

export function FiltersSheet({ open, onClose, onRoute }: { open: boolean; onClose: () => void; onRoute: (filter: 'pending' | 'paid' | 'overdue') => void }) {
  const f = useHistoryFilters()
  const [supplier, setSupplier] = useState(f.supplierContains ?? '')
  const [broker, setBroker] = useState(f.brokerContains ?? '')
  const now = new Date()
  const min = `${now.getFullYear() - 5}-01-01`
  const max = `${now.getFullYear() + 1}-12-31`
  return (
    <Sheet open={open} onClose={onClose} title="Filters & sort"
      footer={
        <div className="flex flex-col gap-2">
          <Button block onClick={() => { f.set({ supplierContains: supplier.trim() || null, brokerContains: broker.trim() || null }); onClose() }}>Apply</Button>
          <Button block variant="ghost" onClick={() => { setSupplier(''); setBroker(''); f.clearAdvanced() }}>Clear advanced filters</Button>
        </div>
      }>
      <label className="flex min-h-14 items-center justify-between gap-3">
        <span>Latest first</span>
        <input type="checkbox" role="switch" className="size-6 accent-[var(--color-primary)]" checked={f.sortNewestFirst} onChange={(e) => f.set({ sortNewestFirst: e.target.checked })} />
      </label>
      <p className="mt-1 mb-1.5 font-extrabold">Amount sort</p>
      <div className="flex flex-wrap gap-2">
        {([[null, 'Off'], ['high', '₹ High→Low'], ['low', '₹ Low→High']] as const).map(([v, label]) => (
          <button key={label} type="button" aria-pressed={f.valueSort === v} onClick={() => f.set({ valueSort: v })}
            className={f.valueSort === v ? 'min-h-12 rounded-full border-2 border-primary bg-primary-soft px-4 font-bold text-primary' : 'min-h-12 rounded-full border-2 border-border px-4 font-bold'}>
            {label}
          </button>
        ))}
      </div>
      <hr className="my-3 border-border" />
      {([['pending', Hourglass, 'Pending (confirmed)'], ['paid', Wallet, 'Paid (server filter)'], ['overdue', AlertTriangle, 'Overdue']] as const).map(([k, Icon, label]) => (
        <button key={k} type="button" className="flex min-h-14 w-full items-center gap-3 rounded-md px-1 text-left hover:bg-surface2" onClick={() => { onRoute(k); onClose() }}>
          <Icon className="size-5 text-body" aria-hidden />{label}
        </button>
      ))}
      <hr className="my-3 border-border" />
      <DateRow label="Purchase date from" value={f.dateFrom} min={min} max={max} onChange={(d) => f.set({ dateFrom: d })} />
      <DateRow label="Purchase date to" value={f.dateTo} min={min} max={max} onChange={(d) => f.set({ dateTo: d })} />
      <div className="mt-3 flex flex-col gap-3">
        <Select label="Package type" value={f.packKind ?? ''} placeholder="Any"
          options={[{ value: 'bag', label: 'Bag only' }, { value: 'box', label: 'Box only' }, { value: 'tin', label: 'Tin only' }, { value: 'mixed', label: 'Mixed' }]}
          onChange={(e) => f.set({ packKind: (e.target.value || null) as PackKindFilter | null })} />
        <Input label="Supplier name contains" value={supplier} onChange={(e) => setSupplier(e.target.value)} />
        <Input label="Broker name contains" value={broker} onChange={(e) => setBroker(e.target.value)} />
      </div>
    </Sheet>
  )
}

function DateRow({ label, value, min, max, onChange }: { label: string; value: Date | null; min: string; max: string; onChange: (d: Date | null) => void }) {
  return (
    <div className="flex items-end gap-2 py-1">
      <div className="flex-1">
        <Input label={label} type="date" min={min} max={max} value={value ? toApiDate(value) : ''} placeholder="Any"
          onChange={(e) => onChange(fromInput(e.target.value))} />
      </div>
      <button type="button" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => onChange(null)} className="grid size-14 place-items-center rounded-md hover:bg-surface2">
        <X className="size-5" aria-hidden />
      </button>
    </div>
  )
}
