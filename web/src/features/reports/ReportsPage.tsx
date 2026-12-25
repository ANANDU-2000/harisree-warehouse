/** Port of reports_shell_page.dart + tabs (overview/items/suppliers/categories) + reports_item_report_page.dart. Totals come from the backend. */
import { useQuery } from '@tanstack/react-query'
import { Download } from '@/ui/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { presetRange, type PeriodPreset } from '@/features/purchase/components/HistorySheets'
import { downloadBlob } from '@/features/purchase/pdf/purchasePdf'
import { toApiDate } from '@/state/analyticsRange'
import { BarCard } from './ReportsCharts'
import { activeFilterCount, EMPTY_FILTERS, parseFilters, ReportsFilterSheet, type ReportFilters } from './ReportsFilterSheet'
import { SlidersHorizontal } from '@/ui/icons'
import { filterStockRows, StockReport, stockReportCsv, stockReportHead, type StockShow, type StockSummary } from './StockReport'
import { Button, Card, Chip, EmptyState, ErrorState, formatDate, formatMoney, Input, PageHeader, SearchField, SkeletonList } from '@/ui'

type Obj = Record<string, unknown>
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const s = (v: unknown) => (v == null ? '' : String(v))
const TABS = [['overview', 'Overview'], ['items', 'Items'], ['suppliers', 'Suppliers'], ['categories', 'Categories'], ['types', 'Types'], ['stock', 'Stock']] as const
type Tab = (typeof TABS)[number][0]
const PERIODS: [Exclude<PeriodPreset, 'custom'>, string][] = [['today', 'Today'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year'], ['allTime', 'All time']]

export const csvEscape = (v: unknown) => { const t = s(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
export const toCsv = (head: string[], rows: unknown[][]) => [head, ...rows].map((r) => r.map(csvEscape).join(',')).join('\n')

function usePeriod() {
  const [sp, setSp] = useSearchParams()
  const p = (sp.get('period') as Exclude<PeriodPreset, 'custom'>) || 'month'
  const custom = sp.get('from') && sp.get('to') ? { from: sp.get('from')!, to: sp.get('to')! } : null
  const range = useMemo(() => { if (custom) return custom; const r = presetRange(p); return { from: toApiDate(r.from), to: toApiDate(r.to) } }, [p, custom?.from, custom?.to]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (next: Record<string, string | null>) => { const q = new URLSearchParams(sp); for (const [k, v] of Object.entries(next)) if (v == null) q.delete(k); else q.set(k, v); setSp(q, { replace: true }) }
  const filters = parseFilters((() => { try { return JSON.parse(sp.get('f') ?? '{}') } catch { return {} } })())
  const setFilters = (f: ReportFilters) => set({ f: JSON.stringify(f) === JSON.stringify(EMPTY_FILTERS) ? null : JSON.stringify(f) })
  return { p, custom, range, set, sp, filters, setFilters }
}

export default function ReportsPage() {
  const bid = useBusinessId(); const nav = useNavigate()
  const { p, custom, range, set, sp, filters, setFilters } = usePeriod()
  const [sheet, setSheet] = useState(false)
  const tab = (sp.get('tab') as Tab) || 'overview'
  const [text, setText] = useState('')
  const tabRow = useRef<HTMLDivElement>(null)
  useEffect(() => { const row = tabRow.current, el = row?.querySelector<HTMLElement>('[aria-pressed="true"]'); if (row && el) row.scrollLeft = el.offsetLeft - row.offsetLeft - (row.clientWidth - el.offsetWidth) / 2 }, [tab])
  const key = (k: string) => ['reports', bid, k, range.from, range.to]
  const get = <T,>(path: string, extra: Record<string, unknown> = {}) => ({ queryFn: ({ signal }: { signal: AbortSignal }) => api<T>(bizPath(bid, path), { signal, query: { from: range.from, to: range.to, ...extra } }), enabled: !!bid })
  const fkey = JSON.stringify(filters)
  const summary = useQuery({ queryKey: key('summary'), ...get<Obj>('/reports/trade-summary') })
  const daily = useQuery({ queryKey: key('daily'), ...get<Obj[]>('/reports/trade-daily-profit'), enabled: !!bid && tab === 'overview' })
  const items = useQuery({ queryKey: [...key('items'), fkey], ...get<Obj[]>('/reports/trade-items', { supplier_id: filters.sup, category_id: filters.cat, sort: filters.sort }), enabled: !!bid && tab === 'items' })
  const suppliers = useQuery({ queryKey: key('suppliers'), ...get<Obj[]>('/reports/trade-suppliers'), enabled: !!bid && tab === 'suppliers' })
  const cats = useQuery({ queryKey: key('cats'), ...get<Obj[]>('/reports/trade-categories'), enabled: !!bid && tab === 'categories' })
  const typesQ = useQuery({ queryKey: key('types'), ...get<Obj[]>('/reports/trade-types'), enabled: !!bid && tab === 'types' })
  const topItems = useQuery({ queryKey: key('top-items'), ...get<Obj[]>('/reports/trade-items', { sort: 'highestValue', limit: 6 }), enabled: !!bid && tab === 'overview' })
  const stockQ = useQuery({ queryKey: key('stock'), ...get<StockSummary>('/stock/physical-counts/summary'), enabled: !!bid && tab === 'stock' })
  const show = (sp.get('show') as StockShow) || 'all'
  const sm = summary.data
  const minV = Number(filters.min) || 0; const maxV = Number(filters.max) || Infinity
  const itemRows = (items.data ?? []).filter((r) => (filters.unit === 'all' || s(r.unit).toLowerCase() === filters.unit) && n(r.total_purchase) >= minV && n(r.total_purchase) <= maxV)
  const supRows = (suppliers.data ?? []).filter((r) => (!filters.sup.length || filters.sup.includes(s(r.supplier_id))) && n(r.total_purchase) >= minV && n(r.total_purchase) <= maxV)
  const q = text.trim().toLowerCase()
  const match = (v: unknown) => !q || s(v).toLowerCase().includes(q)
  const active = tab === 'items' ? items : tab === 'suppliers' ? suppliers : tab === 'categories' ? cats : tab === 'types' ? typesQ : tab === 'stock' ? stockQ : summary
  const exportCsv = () => {
    let csv: string
    if (tab === 'items') csv = toCsv(['Item', 'Qty', 'Unit', 'Purchase'], itemRows.map((r) => [r.item_name, r.total_qty, r.unit, r.total_purchase]))
    else if (tab === 'suppliers') csv = toCsv(['Supplier', 'Bills', 'Qty', 'Purchase'], supRows.map((r) => [r.supplier_name, r.purchase_count, r.total_qty, r.total_purchase]))
    else if (tab === 'stock') csv = show === 'uncounted' ? toCsv(['Item', 'Unit', 'Stock now'], (stockQ.data?.not_counted ?? []).map((r) => [r.name, r.unit, r.in_hand])) : toCsv(stockReportHead, filterStockRows(stockQ.data?.items ?? [], show).map(stockReportCsv))
    else if (tab === 'types') csv = toCsv(['Type', 'Category', 'Purchase'], (typesQ.data ?? []).map((r) => [r.type_name, r.category_name, r.total_purchase]))
    else if (tab === 'categories') csv = toCsv(['Category', 'Items', 'Purchase'], (cats.data ?? []).map((r) => [r.category_name, r.item_count, r.total_purchase]))
    else csv = toCsv(['Metric', 'Value'], [['Total purchase', sm?.total_purchase], ['Bills', sm?.deals], ['Total qty', sm?.total_qty], ['Average cost', sm?.avg_cost]])
    downloadBlob(new Blob([csv], { type: 'text/csv' }), `report_${tab}_${range.from}_${range.to}.csv`)
  }
  return (
    <div data-testid="reports-page" className="mx-auto min-w-0 max-w-5xl">
      <PageHeader title="Reports" />
      <div className="chip-row mb-1.5" role="group" aria-label="Period">{PERIODS.map(([k, l]) => <Chip key={k} selected={!custom && p === k} onClick={() => set({ period: k, from: null, to: null })}>{l}</Chip>)}</div>
      <div className="mb-2 grid grid-cols-2 items-end gap-2 tablet:max-w-md"><Input label="From" type="date" value={range.from} onChange={(e) => e.target.value && set({ from: e.target.value, to: range.to })} /><Input label="To" type="date" value={range.to} onChange={(e) => e.target.value && set({ from: range.from, to: e.target.value })} /></div>
      <div className="mb-2 flex items-center gap-2"><div ref={tabRow} className="chip-row min-w-0 flex-1" role="group" aria-label="Report">{TABS.map(([k, l]) => <Chip key={k} selected={tab === k} onClick={() => set({ tab: k })}>{l}</Chip>)}</div><Button small variant="secondary" className="shrink-0 max-tablet:hidden" icon={<Download size={16} />} onClick={exportCsv}>Export CSV</Button></div>
      {tab === 'overview' ? <Button small variant="secondary" className="mb-2 tablet:hidden" icon={<Download size={16} />} onClick={exportCsv}>Export CSV</Button> : <div className="mb-2 flex items-center gap-2"><SearchField label="Search report" value={text} onChange={setText} placeholder="Search" />{tab !== 'stock' && <Button variant="secondary" className="shrink-0 px-4" icon={<SlidersHorizontal size={16} />} onClick={() => setSheet(true)}>Filters{activeFilterCount(filters) ? ` (${activeFilterCount(filters)})` : ''}</Button>}<button type="button" aria-label="Export CSV" onClick={exportCsv} className="grid size-12 shrink-0 place-items-center rounded-xl border border-border bg-card text-text tablet:hidden"><Download size={20} /></button></div>}
      {sheet && <ReportsFilterSheet open key={fkey} onClose={() => setSheet(false)} value={filters} onApply={setFilters} tab={tab} />}
      {active.isLoading ? <SkeletonList rows={5} /> : active.isError ? <ErrorState message="Could not load report data" onRetry={() => void active.refetch()} />
        : tab === 'stock' ? (stockQ.data ? <StockReport data={stockQ.data} show={show} setShow={(v) => set({ show: v === 'all' ? null : v })} query={q} /> : <SkeletonList rows={5} />)
        : tab === 'overview' ? (
          n(sm?.deals) === 0 ? <EmptyState title="No purchases in this period." message="Pick another period to see totals." />
            : <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="report-kpis">
                <Kpi label="Spend" value={formatMoney(n(sm?.total_purchase))} /><Kpi label="Bills" value={String(n(sm?.deals))} />
                <Kpi label="Total qty" value={String(n(sm?.total_qty))} /><Kpi label="Avg cost" value={formatMoney(n(sm?.avg_cost))} />
              </div>
              <div className="grid gap-2 lg:grid-cols-2">
              <BarCard title="Daily spend" testId="chart-daily" data={(daily.data ?? []).map((d) => ({ label: s(d.d).slice(5), value: Math.abs(n(d.profit)) }))} />
              <BarCard title="Top items" testId="chart-items" data={(topItems.data ?? []).slice(0, 6).map((r) => ({ label: s(r.item_name), value: n(r.total_purchase) }))} />
              </div>
              <Card className="p-2.5"><p className="mb-0.5 text-[13px] font-semibold">Units</p><p className="text-sm text-body">Bags {n((sm?.unit_totals as Obj)?.total_bags)} · Boxes {n((sm?.unit_totals as Obj)?.total_boxes)} · Tins {n((sm?.unit_totals as Obj)?.total_tins)} · Kg {n((sm?.unit_totals as Obj)?.total_kg)}</p></Card>
              {(daily.data ?? []).length > 0 && <Card className="p-2.5"><p className="mb-0.5 text-[13px] font-semibold">Daily</p><ul className="divide-y divide-border text-sm">{(daily.data ?? []).map((d) => <li key={s(d.d)} className="flex justify-between py-1.5"><span>{formatDate(s(d.d))}</span><b>{formatMoney(Math.abs(n(d.profit)))}</b></li>)}</ul></Card>}
            </div>)
        : tab === 'items' ? <List rows={itemRows.filter((r) => match(r.item_name))} empty="No items in this period." render={(r) => ({ id: s(r.catalog_item_id), title: s(r.item_name), sub: `${n(r.total_qty)} ${s(r.unit)} · ${n(r.purchase_count)} bills`, amount: n(r.total_purchase), to: `/reports/item/${s(r.catalog_item_id)}` })} nav={nav} />
        : tab === 'suppliers' ? <List rows={supRows.filter((r) => match(r.supplier_name))} empty="No suppliers in this period." render={(r) => ({ id: s(r.supplier_id), title: s(r.supplier_name), sub: `${n(r.deals)} bills · qty ${n(r.total_qty)}`, amount: n(r.total_purchase), to: `/supplier/${s(r.supplier_id)}/ledger` })} nav={nav} />
        : tab === 'types' ? <List rows={(typesQ.data ?? []).filter((r) => match(r.type_name) || match(r.category_name))} empty="No types in this period." render={(r) => ({ id: s(r.type_id) || s(r.type_name) + s(r.category_name), title: s(r.type_name), sub: s(r.category_name), amount: n(r.total_purchase), to: '/catalog' })} nav={nav} />
        : <List rows={(cats.data ?? []).filter((r) => match(r.category_name))} empty="No categories in this period." render={(r) => ({ id: s(r.category_name), title: s(r.category_name), sub: `${n(r.item_count)} items`, amount: n(r.total_purchase), to: `/contacts/category?name=${encodeURIComponent(s(r.category_name))}` })} nav={nav} />}
    </div>
  )
}
const Kpi = ({ label, value }: { label: string; value: string }) => <Card className="min-w-0 p-2.5"><p className="text-[11px] font-semibold text-muted">{label}</p><p className="truncate text-base font-bold">{value}</p></Card>
function List({ rows, empty, render, nav }: { rows: Obj[]; empty: string; render: (r: Obj) => { id: string; title: string; sub: string; amount: number; to: string }; nav: (to: string) => void }) {
  if (!rows.length) return <EmptyState title={empty} message="" />
  return <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card" data-testid="report-rows">{rows.map((r) => { const v = render(r); return <li key={v.id}><button className="flex min-h-12 w-full items-center gap-2 px-3 py-1.5 text-left active:bg-surface2" onClick={() => nav(v.to)}><span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{v.title}</span><span className="block truncate text-xs text-muted">{v.sub}</span></span><b className="shrink-0 text-sm">{formatMoney(v.amount)}</b></button></li> })}</ul>
}

export function ReportItemPage() {
  const { catalogItemId = '' } = useParams()
  const bid = useBusinessId(); const nav = useNavigate()
  const { range } = usePeriod()
  const q = useQuery({ queryKey: ['reports', bid, 'item', catalogItemId, range.from, range.to], enabled: !!bid && !!catalogItemId, queryFn: ({ signal }) => api<Obj>(bizPath(bid, `/reports/item/${catalogItemId}`), { signal, query: { from: range.from, to: range.to, limit: 50, offset: 0 } }) })
  const sm = (q.data?.summary ?? {}) as Obj; const lines = (q.data?.lines as Obj[]) ?? []
  return (
    <div data-testid="report-item-page" className="mx-auto max-w-4xl">
      <PageHeader title={s(q.data?.item_name) || 'Item report'} />
      {q.isLoading ? <SkeletonList rows={4} /> : q.isError ? <ErrorState message="Could not load item report" onRetry={() => void q.refetch()} /> : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4"><Kpi label="Total purchase" value={formatMoney(n(sm.total_purchase))} /><Kpi label="Total qty" value={String(n(sm.total_qty))} /><Kpi label="Bills" value={String(n(sm.purchase_count))} /><Kpi label="Avg rate" value={formatMoney(n(sm.rate_avg))} /></div>
          <Button variant="secondary" onClick={() => nav(`/catalog/item/${catalogItemId}`)}>Open item</Button>
          <h2 className="font-extrabold">Purchases</h2>
          {lines.length === 0 ? <EmptyState title="No purchases in this period." message="" /> : <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{lines.map((l) => <li key={s(l.purchase_id)}><button className="flex min-h-12 w-full items-center gap-2 px-3 py-1.5 text-left active:bg-surface2" onClick={() => nav(`/reports/purchase/${s(l.purchase_id)}`)}><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{s(l.human_id)}</span><span className="block text-xs text-muted">{formatDate(s(l.purchase_date))} · {n(l.qty)} {s(l.unit)} @ {formatMoney(n(l.rate))} · {s(l.supplier_name)}</span></span><b className="shrink-0 text-sm">{formatMoney(n(l.line_amount))}</b></button></li>)}</ul>}
        </div>)}
    </div>
  )
}

export function ReportPurchaseRedirect() { const { purchaseId = '' } = useParams(); const nav = useNavigate(); useEffect(() => { void nav(`/purchase/detail/${purchaseId}`, { replace: true }) }, [purchaseId, nav]); return null }
/** An item id opens its report. Old bills have only a name, which has no report: that opens the search. */
export function ItemAnalyticsRedirect() { const { itemKey = '' } = useParams(); return <Navigate to={/^[0-9a-f-]{36}$/i.test(itemKey) ? `/reports/item/${itemKey}` : `/search?q=${encodeURIComponent(itemKey)}`} replace /> }

/** /reports/item-detail?k=&n= (ReportsItemReportFallbackPage): same item report, opened by key. */
export function ReportItemDetailRedirect() { const [sp] = useSearchParams(); const k = sp.get('k') ?? ''; return <Navigate to={k ? `/reports/item/${encodeURIComponent(k)}` : '/reports?tab=items'} replace /> }
