/** Ports of catalog_duplicates_page, catalog_missing_codes_page, catalog_setup_reorder_levels_page. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ApiError, api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Printer } from '@/ui/icons'
import { Button, EmptyState, ErrorState, ListCard, PageHeader, RowText, SearchField, SkeletonList, StickyActions, toast } from '@/ui'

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
    <div data-testid="duplicates-page" className="mx-auto max-w-3xl">
      <PageHeader title="Possible duplicates" />
      {q.isLoading ? <SkeletonList rows={5} /> : q.isError
        ? (q.error instanceof ApiError && q.error.status === 403 ? <EmptyState title="Only the owner can review duplicates" message="Ask the owner to clean up similar items." action={<Button onClick={() => nav('/catalog')}>Open catalog</Button>} /> : <ErrorState message="Unable to load duplicates" onRetry={() => void q.refetch()} />)
        : pairs.length === 0 ? <EmptyState title="No similar names found" message="Catalog hygiene looks good — no near-duplicate pairs." action={<Button onClick={() => nav('/catalog')}>Open catalog</Button>} />
        : <>
          <p className="mb-3 rounded-xl bg-info-bg px-4 py-3 text-sm font-semibold">{pairs.length === 1 ? '1 pair looks the same. Review and archive one.' : `${pairs.length} pairs look the same. Review and archive one.`}</p>
          <ul className="space-y-3">{pairs.map((p) => (
            <li key={`${s(p.id_a)}-${s(p.id_b)}`} className="overflow-hidden rounded-2xl border border-border bg-card" data-testid="dup-pair">
              <p className="bg-surface2 px-4 py-1.5 text-xs font-bold tracking-wide text-muted uppercase">{Math.round(Number(p.score ?? 0) * 100)}% similar</p>
              {([['a', p.id_a, p.name_a], ['b', p.id_b, p.name_b]] as const).map(([k, id, name]) => (
                <div key={k} className="flex min-h-14 items-center gap-2 border-t border-border pr-2 pl-4 first-of-type:border-t-0">
                  <Link to={`/catalog/item/${s(id)}`} className="min-w-0 flex-1 py-2 text-[15px] font-semibold break-words text-text">{s(name)}</Link>
                  <Button small variant="secondary" className="shrink-0 px-3.5" disabled={archive.isPending} aria-label={`Archive ${s(name)}`} onClick={() => archive.mutate(s(id))}>Archive</Button>
                </div>))}
            </li>))}</ul></>}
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
      return out.sort((a, b) => Number(b.in_hand ?? b.current_stock ?? 0) - Number(a.in_hand ?? a.current_stock ?? 0))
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
    <div data-testid="missing-codes-page" className="mx-auto max-w-3xl">
      <PageHeader title="Missing item codes" />
      {q.isLoading ? <SkeletonList rows={8} /> : q.isError ? <ErrorState message="Unable to load items" onRetry={() => void q.refetch()} />
        : rows.length === 0 ? <EmptyState title="All items have codes" message="Every catalog item already has an item code assigned." action={<Button onClick={() => nav('/catalog')}>Open catalog</Button>} />
        : <>
          <p className="mb-3 rounded-xl border border-border-strong bg-white text-text px-4 py-3 text-sm font-semibold">{rows.length === 1 ? '1 item has no barcode. Generate a code, then print its label.' : `${rows.length} items have no barcode. Generate a code, then print the label.`}</p>
          <ListCard>{rows.map((it) => { const id = s(it.id); const name = s(it.name) || 'Item'; return (
            <li key={id} data-testid="missing-code-row" className="flex min-h-16 items-center gap-1 py-1.5 pr-1 pl-4">
              <RowText wrap title={name} sub={s(it.category_name) || 'No barcode code'} />
              <Button small variant="secondary" className="shrink-0 px-3.5" loading={busy === id} onClick={() => void gen(id, name)}>Generate</Button>
              <button type="button" aria-label={`Print label for ${name}`} title="Print label" className="grid size-11 shrink-0 place-items-center text-muted" onClick={() => nav(`/barcode/print/${encodeURIComponent(id)}`)}><Printer className="size-5" /></button>
            </li>) })}</ListCard></>}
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
    <div data-testid="reorder-setup-page" className="mx-auto max-w-3xl">
      <PageHeader title="Set reorder levels" />
      <SearchField className="mb-3" label="Search item/category/subcategory" value={search} onChange={setSearch} placeholder="Search item or category" />
      {q.isLoading ? <SkeletonList rows={8} /> : q.isError ? <ErrorState message="Unable to load items" onRetry={() => void q.refetch()} />
        : visible.length === 0 ? <EmptyState title={rows.length === 0 ? 'All reorder levels set' : 'No items match search'} message={rows.length === 0 ? 'Every catalog item already has a reorder threshold.' : 'Try another name, or clear search.'} action={<Button onClick={() => (rows.length === 0 ? nav(-1) : setSearch(''))}>{rows.length === 0 ? 'Done' : 'Clear search'}</Button>} />
        : <>
          <p className="mb-2 px-1 text-sm text-muted">{visible.length} of {rows.length} items have no reorder threshold</p>
          <ListCard className="mb-3">{visible.map((it) => { const id = s(it.id); const unit = s(it.default_unit ?? it.unit) || 'bag'; return (
            <li key={id} data-testid="reorder-setup-row" className="flex min-h-16 items-center gap-3 px-4 py-2">
              <RowText wrap title={s(it.name)} sub={s(it.category_name)} />
              <input aria-label={`Reorder level for ${s(it.name)}`} placeholder="0" className="field !w-20 shrink-0 text-right" value={vals[id] ?? ''} inputMode="decimal" onChange={(e) => setVals((v) => ({ ...v, [id]: e.target.value.replace(/[^\d.]/g, '') }))} />
              <span className="w-11 shrink-0 truncate text-sm text-muted">{unit}</span>
            </li>) })}</ListCard>
          <StickyActions><Button block loading={save.isPending} onClick={saveAll}>Save reorder levels</Button></StickyActions></>}
    </div>
  )
}
