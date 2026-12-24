/** Reports → Stock: what each item did in the period. Opening + received − sold + extra + other = closing. Numbers come from the server. */
import { ChevronRight } from '@/ui/icons'
import { clsx } from 'clsx'
import { Link } from 'react-router'
import { EmptyState, RowText } from '@/ui'

export interface StockRow {
  item_id: string; name: string; item_code: string | null; unit: string | null
  opening: number; received: number; sold: number; extra: number; other: number; closing: number; counted: number | null
}
export interface StockSummary {
  items_counted: number; items_sold: number; items_extra: number; items_not_counted: number
  items: StockRow[]; not_counted: { item_id: string; name: string; item_code: string | null; unit: string | null; in_hand: number }[]
}
export type StockShow = 'all' | 'sold' | 'extra' | 'uncounted'

const fmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 })
const many = (v: number, unit: string | null) => { const u = (unit ?? '').toLowerCase(); return `${fmt.format(v)} ${v === 1 || !/^(bag|tin|piece|box)$/.test(u) ? u : u === 'box' ? 'boxes' : `${u}s`}`.trim() }
const signed = (v: number) => (v > 0 ? `+${fmt.format(v)}` : fmt.format(v))
export const stockReportHead = ['Item', 'Unit', 'Opening', 'Received', 'Sold or missing', 'Extra found', 'Other changes', 'Closing', 'Last count']
export const stockReportCsv = (r: StockRow) => [r.name, r.unit, r.opening, r.received, r.sold, r.extra, r.other, r.closing, r.counted ?? '']
export const filterStockRows = (rows: StockRow[], show: StockShow) => (show === 'sold' ? rows.filter((r) => r.sold > 0) : show === 'extra' ? rows.filter((r) => r.extra > 0) : rows)

export function StockReport({ data, show, setShow, query }: { data: StockSummary; show: StockShow; setShow: (v: StockShow) => void; query: string }) {
  const match = (r: { name: string; item_code: string | null }) => !query || r.name.toLowerCase().includes(query) || (r.item_code ?? '').toLowerCase().includes(query)
  const rows = filterStockRows(data.items, show).filter(match)
  const uncounted = data.not_counted.filter(match)
  const tiles: [StockShow, string, number, string][] = [
    ['all', 'All changes', data.items.length, 'text-text'], ['sold', 'Sold or missing', data.items_sold, 'text-text'],
    ['extra', 'Extra', data.items_extra, data.items_extra ? 'text-warning' : 'text-text'], ['uncounted', 'Not checked', data.items_not_counted, data.items_not_counted ? 'text-error' : 'text-text'],
  ]
  return (
    <div className="space-y-3" data-testid="stock-report">
      <div className="grid grid-cols-2 gap-2 tablet:grid-cols-4" role="group" aria-label="Show items">
        {tiles.map(([k, label, value, tone]) => (
          <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={clsx('min-w-0 rounded-xl border bg-card px-3 py-2.5 text-left', show === k ? 'border-primary ring-1 ring-primary' : 'border-border')}>
            <span className="block text-[13px] font-medium text-muted">{label}</span>
            <span className={clsx('block text-lg leading-6 font-bold', tone)}>{value} {value === 1 ? 'item' : 'items'}</span>
          </button>
        ))}
      </div>
      {show === 'uncounted' ? (
        uncounted.length === 0 ? <EmptyState title={query ? 'No matches' : 'Everything was checked'} message={query ? 'Try another name or code.' : 'Every item with stock has a count in this period.'} />
          : <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card" data-testid="stock-report-rows">{uncounted.map((r) => (
            <li key={r.item_id}><Link to={`/catalog/item/${r.item_id}`} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-surface2"><RowText title={r.name} sub={`Stock now ${many(r.in_hand, r.unit)}`} /><ChevronRight className="size-4 shrink-0 text-muted" /></Link></li>))}</ul>
      ) : rows.length === 0 ? <EmptyState title={query ? 'No matches' : 'Nothing to show'} message={query ? 'Try another name or code.' : 'No stock was received, counted or changed this way in the period.'} />
        : <>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card tablet:hidden" data-testid="stock-report-rows">{rows.map((r) => (
            <li key={r.item_id}><Link to={`/catalog/item/${r.item_id}`} className="block px-4 py-3 active:bg-surface2">
              <span className="flex items-baseline justify-between gap-3"><b className="min-w-0 text-[15px] font-semibold">{r.name}</b><b className="shrink-0">{fmt.format(r.closing)} <span className="text-[13px] font-medium text-muted">{r.unit}</span></b></span>
              <span className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted">
                <span>Opening {fmt.format(r.opening)}</span>
                {r.received !== 0 && <span>Received {signed(r.received)}</span>}
                {r.sold > 0 && <span className="font-semibold text-text">Sold {fmt.format(r.sold)}</span>}
                {r.extra > 0 && <span className="font-semibold text-warning">Extra {signed(r.extra)}</span>}
                {r.other !== 0 && <span>Other {signed(r.other)}</span>}
                {r.counted == null && <span>Not checked</span>}
              </span>
            </Link></li>))}</ul>
          <div className="overflow-x-auto rounded-xl border border-border bg-card max-tablet:hidden">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-border text-left text-muted">{['Item', 'Opening', 'Received', 'Sold', 'Extra', 'Other', 'Closing'].map((h, i) => <th key={h} className={clsx('px-3 py-2.5 font-medium whitespace-nowrap', i > 0 && 'text-right')}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-border">{rows.map((r) => (
                <tr key={r.item_id} className="hover:bg-surface2">
                  <td className="px-3 py-3"><Link className="font-semibold text-text hover:text-primary" to={`/catalog/item/${r.item_id}`}>{r.name}</Link><span className="block text-[13px] text-muted">{r.counted == null ? 'Not checked' : `Counted ${many(r.counted, r.unit)}`}</span></td>
                  {([r.opening, r.received, r.sold, r.extra, r.other, r.closing]).map((v, i) => <td key={i} className={clsx('px-3 py-3 text-right whitespace-nowrap tabular-nums', i === 5 && 'font-bold', i === 3 && v > 0 && 'font-semibold text-warning', v === 0 && i > 0 && i < 5 && 'text-muted')}>{v === 0 && i > 0 && i < 5 ? '–' : fmt.format(v)}</td>)}
                </tr>))}</tbody>
            </table>
          </div>
        </>}
    </div>
  )
}
