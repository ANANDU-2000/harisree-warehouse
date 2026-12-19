/** Port of reports_filter_sheet.dart + reports_filter_state.dart (the parts the backend supports) + saved views (report_views.py). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Chip, confirm, Input, Select, Sheet, toast } from '@/ui'

type Obj = Record<string, unknown>
const s = (v: unknown) => (v == null ? '' : String(v))

export interface ReportFilters { sup: string[]; cat: string[]; unit: string; sort: string; min: string; max: string }
export const EMPTY_FILTERS: ReportFilters = { sup: [], cat: [], unit: 'all', sort: 'highestValue', min: '', max: '' }
export const UNITS = ['all', 'bag', 'box', 'tin', 'kg'] as const
export const SORTS: [string, string][] = [['highestValue', 'Highest value'], ['highestQty', 'Highest qty'], ['az', 'A–Z'], ['latest', 'Latest']]
export const activeFilterCount = (f: ReportFilters) => (f.sup.length ? 1 : 0) + (f.cat.length ? 1 : 0) + (f.unit !== 'all' ? 1 : 0) + (f.sort !== 'highestValue' ? 1 : 0) + (f.min || f.max ? 1 : 0)
export const parseFilters = (j: unknown): ReportFilters => { const o = (j && typeof j === 'object' ? j : {}) as Obj; const arr = (v: unknown) => (Array.isArray(v) ? v.map(s) : []); return { ...EMPTY_FILTERS, sup: arr(o.sup), cat: arr(o.cat), unit: s(o.unit) || 'all', sort: s(o.sort) || 'highestValue', min: s(o.min), max: s(o.max) } }

const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])

export function ReportsFilterSheet({ open, onClose, value, onApply, tab }: { open: boolean; onClose: () => void; value: ReportFilters; onApply: (f: ReportFilters) => void; tab: string }) {
  const bid = useBusinessId(); const qc = useQueryClient()
  const [f, setF] = useState<ReportFilters>(value)
  const [viewName, setViewName] = useState('')
  const sups = useQuery({ queryKey: ['reports', bid, 'f-sups'], enabled: !!bid && open, queryFn: () => api<Obj[]>(bizPath(bid, '/suppliers')) })
  const cats = useQuery({ queryKey: ['reports', bid, 'f-cats'], enabled: !!bid && open, queryFn: () => api<Obj[]>(bizPath(bid, '/item-categories')) })
  const views = useQuery({ queryKey: ['reports', bid, 'views'], enabled: !!bid && open, queryFn: () => api<Obj[]>(bizPath(bid, '/report-views')) })
  const invalidate = () => qc.invalidateQueries({ queryKey: ['reports', bid, 'views'] })
  const save = useMutation({ mutationFn: () => api(bizPath(bid, '/report-views'), { method: 'POST', body: { name: viewName.trim(), tab, filters_json: f } }), onSuccess: () => { toast.success('View saved'); setViewName(''); void invalidate() }, onError: (e) => toast.error(friendlyApiError(e)) })
  const rename = useMutation({ mutationFn: (v: { id: string; name: string }) => api(bizPath(bid, `/report-views/${v.id}`), { method: 'PATCH', body: { name: v.name } }), onSuccess: () => void invalidate(), onError: (e) => toast.error(friendlyApiError(e)) })
  const remove = useMutation({ mutationFn: (id: string) => api(bizPath(bid, `/report-views/${id}`), { method: 'DELETE' }), onSuccess: () => { toast.success('View deleted'); void invalidate() }, onError: (e) => toast.error(friendlyApiError(e)) })
  const arr = (d: unknown) => (Array.isArray(d) ? (d as Obj[]) : ((d as { items?: Obj[] } | undefined)?.items ?? []))
  const apply = () => { onApply(f); onClose() }
  return (
    <Sheet open={open} onClose={onClose} title="Report filters" footer={<div className="flex gap-2"><Button variant="secondary" block onClick={() => setF(EMPTY_FILTERS)}>Reset</Button><Button block onClick={apply}>Apply</Button></div>}>
      <div className="space-y-4" data-testid="report-filter-sheet">
        <div><p className="mb-1 font-extrabold">Unit</p><div className="flex flex-wrap gap-2">{UNITS.map((u) => <Chip key={u} selected={f.unit === u} onClick={() => setF({ ...f, unit: u })}>{u === 'all' ? 'All' : u.toUpperCase()}</Chip>)}</div></div>
        <Select label="Sort by" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })} options={SORTS.map(([v, l]) => ({ value: v, label: l }))} />
        <div className="grid grid-cols-2 gap-2"><Input label="Min purchase value" inputMode="decimal" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value.replace(/[^\d.]/g, '') })} /><Input label="Max purchase value" inputMode="decimal" value={f.max} onChange={(e) => setF({ ...f, max: e.target.value.replace(/[^\d.]/g, '') })} /></div>
        <div><p className="mb-1 font-extrabold">Suppliers</p><div className="flex max-h-32 flex-wrap gap-2 overflow-auto">{arr(sups.data).map((x) => <Chip key={s(x.id)} selected={f.sup.includes(s(x.id))} onClick={() => setF({ ...f, sup: toggle(f.sup, s(x.id)) })}>{s(x.name)}</Chip>)}</div></div>
        <div><p className="mb-1 font-extrabold">Categories</p><div className="flex max-h-32 flex-wrap gap-2 overflow-auto">{arr(cats.data).map((x) => <Chip key={s(x.id)} selected={f.cat.includes(s(x.id))} onClick={() => setF({ ...f, cat: toggle(f.cat, s(x.id)) })}>{s(x.name)}</Chip>)}</div></div>
        <div className="space-y-2 border-t border-border pt-3" data-testid="saved-views">
          <p className="font-extrabold">Saved views</p>
          {arr(views.data).length === 0 && <p className="text-body">No saved views yet.</p>}
          {arr(views.data).map((v) => (
            <div key={s(v.id)} className="flex items-center gap-2" data-testid="saved-view">
              <button className="flex-1 rounded-lg border border-border bg-card p-2 text-left font-bold" onClick={() => { const nf = parseFilters(v.filters_json); setF(nf); onApply(nf); onClose() }}>{s(v.name)}<span className="ml-2 text-xs font-normal text-muted">{s(v.tab)}</span></button>
              <Button small variant="ghost" onClick={() => { const n = window.prompt('Rename view', s(v.name)); if (n?.trim()) rename.mutate({ id: s(v.id), name: n.trim() }) }}>Rename</Button>
              <Button small variant="ghost" onClick={async () => { if (await confirm({ title: 'Delete view?', message: s(v.name), confirmLabel: 'Delete', danger: true })) remove.mutate(s(v.id)) }}>Delete</Button>
            </div>))}
          <div className="flex items-end gap-2"><div className="flex-1"><Input label="Save current filters as" value={viewName} onChange={(e) => setViewName(e.target.value)} /></div><Button disabled={!viewName.trim()} loading={save.isPending} onClick={() => save.mutate()}>Save view</Button></div>
        </div>
      </div>
    </Sheet>
  )
}
