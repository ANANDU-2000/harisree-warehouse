/** Ports of catalog_duplicates_page, catalog_missing_codes_page, catalog_setup_reorder_levels_page. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ApiError, api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, EmptyState, ErrorState, Input, PageHeader, SkeletonList, toast } from '@/ui'

type Obj = Record<string, unknown>
const s = (v: unknown) => (v == null ? '' : String(v))

export function DuplicatesPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const nav = useNavigate()
  const q = useQuery({ queryKey: ['catalog', bid, 'dups'], enabled: !!bid, retry: false, queryFn: ({ signal }) => api<Obj>(bizPath(bid, '/catalog/duplicate-clusters'), { signal, query: { min_score: 0.85 } }) })
  const archive = useMutation({
    mutationFn: (id: string) => api(bizPath(bid, '/catalog/items/bulk-archive'), { method: 'POST', body: { item_ids: [id] } }),
    onSuccess: () => { toast.success('Archived duplicate'); void qc.invalidateQueries({ queryKey: ['catalog', bid] }) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const pairs = ((q.data?.pairs as Obj[]) ?? []).filter((p) => p && typeof p === 'object')
  return (
    <div data-testid="duplicates-page">
      <PageHeader title="Possible duplicates" />
      {q.isLoading ? <SkeletonList rows={5} /> : q.isError
        ? (q.error instanceof ApiError && q.error.status === 403 ? <EmptyState title="Only the owner can review duplicates" message="Ask the owner to clean up similar items." action={<Button onClick={() => nav('/catalog')}>Open catalog</Button>} /> : <ErrorState message="Unable to load duplicates" onRetry={() => void q.refetch()} />)
        : pairs.length === 0 ? <EmptyState title="No similar names found" message="Catalog hygiene looks good — no near-duplicate pairs." action={<Button onClick={() => nav('/catalog')}>Open catalog</Button>} />
        : <>
          <p className="mb-3 rounded-lg bg-info-bg p-3 font-semibold">{pairs.length === 1 ? '1 pair looks the same. Review and archive one.' : `${pairs.length} pairs look the same. Review and archive one.`}</p>
          <Card className="divide-y divide-border">{pairs.map((p) => (
            <div key={`${s(p.id_a)}-${s(p.id_b)}`} className="flex items-center gap-3 p-3" data-testid="dup-pair">
              <Link to={`/catalog/item/${s(p.id_a)}`} className="min-w-0 flex-1"><span className="block font-extrabold">{s(p.name_a)} ↔ {s(p.name_b)}</span><span className="text-body">{Math.round(Number(p.score ?? 0) * 100)}% similar</span></Link>
              <Button small variant="secondary" onClick={() => archive.mutate(s(p.id_b))}>Archive B</Button>
            </div>))}</Card></>}
    </div>
  )
}

export function MissingCodesPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const nav = useNavigate()
  const [busy, setBusy] = useState<string | null>(null)
  const q = useQuery({
    queryKey: ['catalog', bid, 'missing-codes'], enabled: !!bid,
    queryFn: async ({ signal }) => {
      const out: Obj[] = []
      for (let page = 1; page <= 40; page++) {
        const r = await api<{ total?: number; items?: Obj[] }>(bizPath(bid, '/stock/list'), { signal, query: { page, per_page: 500, status: 'all', missing_item_code: 'true' } })
        out.push(...(r.items ?? []))
        if (page * 500 >= Number(r.total ?? 0)) break
      }
      return out.sort((a, b) => Number(b.current_stock ?? 0) - Number(a.current_stock ?? 0))
    },
  })
  const gen = async (id: string, name: string) => {
    if (busy) return
    setBusy(id)
    try {
      const out = await api<Obj>(bizPath(bid, `/catalog-items/${id}/generate-code`), { method: 'POST', body: {} })
      toast.success(`${name} · code ${s(out.item_code) || 'assigned'}`)
      await qc.invalidateQueries({ queryKey: ['catalog', bid] }); void qc.invalidateQueries({ queryKey: ['stock', bid] })
    } catch (e) { toast.error(friendlyApiError(e)) } finally { setBusy(null) }
  }
  const rows = q.data ?? []
  return (
    <div data-testid="missing-codes-page">
      <PageHeader title="Missing item codes" />
      {q.isLoading ? <SkeletonList rows={8} /> : q.isError ? <ErrorState message="Unable to load items" onRetry={() => void q.refetch()} />
        : rows.length === 0 ? <EmptyState title="All items have codes" message="Every catalog item already has an item code assigned." action={<Button onClick={() => nav('/catalog')}>Open catalog</Button>} />
        : <>
          <p className="mb-3 rounded-lg bg-warning-bg p-3 font-semibold">{rows.length === 1 ? '1 item has no barcode. Generate a code, then print its label.' : `${rows.length} items have no barcode. Generate a code, then print the label.`}</p>
          <ul className="space-y-2">{rows.map((it) => { const id = s(it.id); const name = s(it.name) || 'Item'; return (
            <li key={id} data-testid="missing-code-row"><Card className="flex items-center gap-2 p-3">
              <div className="min-w-0 flex-1"><span className="block font-extrabold">{name}</span><span className="text-body">{s(it.category_name) || 'No barcode code'}</span></div>
              <Button small variant="secondary" loading={busy === id} onClick={() => void gen(id, name)}>Generate</Button>
              <Button small variant="ghost" onClick={() => nav(`/barcode/print/${encodeURIComponent(id)}`)}>Print label</Button>
            </Card></li>) })}</ul></>}
    </div>
  )
}

export function SetupReorderLevelsPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const nav = useNavigate()
  const [search, setSearch] = useState('')
  const [vals, setVals] = useState<Record<string, string>>({})
  const q = useQuery({
    queryKey: ['stock', bid, 'reorder-setup'], enabled: !!bid,
    queryFn: async ({ signal }) => {
      const out: Obj[] = []
      for (let page = 1; page <= 40; page++) {
        const r = await api<{ total?: number; items?: Obj[] }>(bizPath(bid, '/stock/list'), { signal, query: { page, per_page: 500, status: 'all', sort: 'name' } })
        out.push(...(r.items ?? []))
        if (page * 500 >= Number(r.total ?? 0)) break
      }
      return out
    },
  })
  const rows = useMemo(() => (q.data ?? []).filter((it) => (Number(it.reorder_level) || 0) <= 0), [q.data])
  const visible = useMemo(() => { const t = search.trim().toLowerCase(); return t ? rows.filter((it) => [it.name, it.category_name, it.subcategory_name].some((v) => s(v).toLowerCase().includes(t))) : rows }, [rows, search])
  const save = useMutation({
    mutationFn: async (patches: [string, number][]) => { await Promise.all(patches.map(([id, v]) => api(bizPath(bid, `/catalog-items/${id}`), { method: 'PATCH', body: { reorder_level: v } }))); return patches.length },
    onSuccess: (n) => { toast.success(`Saved ${n} reorder level(s)`); void qc.invalidateQueries({ queryKey: ['stock', bid] }); nav(-1) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const saveAll = () => {
    const patches = rows.flatMap((it) => { const v = Number(vals[s(it.id)]); return Number.isFinite(v) && v > 0 ? [[s(it.id), v] as [string, number]] : [] })
    if (!patches.length) { toast.error('Enter at least one threshold above 0'); return }
    save.mutate(patches)
  }
  return (
    <div data-testid="reorder-setup-page">
      <PageHeader title="Set reorder levels" />
      <div className="mb-2"><Input label="Search item/category/subcategory" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search item/category/subcategory" /></div>
      {q.isLoading ? <SkeletonList rows={8} /> : q.isError ? <ErrorState message="Unable to load items" onRetry={() => void q.refetch()} />
        : visible.length === 0 ? <EmptyState title={rows.length === 0 ? 'All reorder levels set' : 'No items match search'} message={rows.length === 0 ? 'Every catalog item already has a reorder threshold.' : 'Try another name, or clear search.'} action={<Button onClick={() => (rows.length === 0 ? nav(-1) : setSearch(''))}>{rows.length === 0 ? 'Done' : 'Clear search'}</Button>} />
        : <>
          <p className="mb-2 text-body">{visible.length} of {rows.length} items have no reorder threshold</p>
          <ul className="space-y-2">{visible.map((it) => { const id = s(it.id); const unit = s(it.default_unit ?? it.unit) || 'bag'; return (
            <li key={id} data-testid="reorder-setup-row"><Card className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1"><span className="block font-extrabold">{s(it.name)}</span><span className="text-body">{s(it.category_name)}</span></div>
              <div className="w-28"><Input label={unit.toUpperCase()} value={vals[id] ?? ''} inputMode="decimal" onChange={(e) => setVals((v) => ({ ...v, [id]: e.target.value.replace(/[^\d.]/g, '') }))} /></div>
            </Card></li>) })}</ul>
          <div className="mt-3"><Button block loading={save.isPending} onClick={saveAll}>Save reorder levels</Button></div></>}
    </div>
  )
}
