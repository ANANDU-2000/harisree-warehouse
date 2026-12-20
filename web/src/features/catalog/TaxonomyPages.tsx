/** Ports of catalog_taxonomy_hub_page, catalog_add_category/subcategory pages, catalog_category_detail_page, catalog_type_items_page, catalog_add_item_page. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, Chip, EmptyState, ErrorState, Input, PageHeader, Select, SkeletonList, confirm, toast } from '@/ui'
import { invalidateCatalogTaxonomy, typesForCategory, useCatalogItems, useCategoryTypesIndex, useItemCategories } from './catalogApi'
import { QuickTaxonomySheet } from './QuickTaxonomySheet'

const s = (v: unknown) => (v == null ? '' : String(v))

export function TaxonomyHubPage() {
  const nav = useNavigate()
  const cats = useItemCategories()
  const types = useCategoryTypesIndex()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const list = useMemo(() => (cats.data ?? []).filter((c) => !q.trim() || s(c.name).toLowerCase().includes(q.trim().toLowerCase())), [cats.data, q])
  return (
    <div data-testid="taxonomy-page">
      <PageHeader title="Categories" back={<BackBtn to="/settings" />} actions={<Button small variant="secondary" onClick={() => nav('/catalog')}>Full catalog</Button>} />
      <p className="mb-3 text-body">Categories group your items. Expand a row to see subcategories and add new ones.</p>
      <div className="mb-3"><Input label="Search categories" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search categories" /></div>
      {cats.isLoading ? <SkeletonList rows={6} /> : cats.isError ? <ErrorState message="Could not load categories" onRetry={() => void cats.refetch()} />
        : list.length === 0 ? <EmptyState title={q.trim() ? 'No matches' : 'No categories yet'} action={<Button onClick={() => setAdding(true)}>Add category</Button>} />
        : <ul className="space-y-2">{list.map((c) => {
          const id = s(c.id); const ts = typesForCategory(types.data ?? [], id)
          return (
            <li key={id} data-testid="taxonomy-category"><Card className="p-3">
              <button className="flex min-h-11 w-full items-center justify-between text-left font-extrabold" onClick={() => setOpen(open === id ? null : id)}>{s(c.name)}<span className="text-body">{ts.length} {ts.length === 1 ? 'subcategory' : 'subcategories'}</span></button>
              {open === id && <div className="mt-2 space-y-1">{ts.length === 0 ? <p className="text-body">No subcategories yet</p> : ts.map((t) => <Link key={s(t.id)} className="block py-2.5" to={`/catalog/category/${id}/type/${s(t.id)}`}>{s(t.name)}</Link>)}
                <div className="flex gap-2 pt-1"><Button small variant="secondary" onClick={() => nav(`/catalog/category/${id}/new-subcategory`)}>Add subcategory</Button><Button small variant="ghost" onClick={() => nav(`/catalog/category/${id}`)}>Open category</Button></div></div>}
            </Card></li>)
        })}</ul>}
      <div className="mt-4"><Button icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add category</Button></div>
      <QuickTaxonomySheet open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}

export function NewCategoryPage() {
  const nav = useNavigate()
  const done = useRef(false)
  return <div data-testid="new-category-page"><PageHeader title="New category" back={<BackBtn to="/catalog/taxonomy" />} /><QuickTaxonomySheet open onClose={() => { if (!done.current) nav(-1) }} onDone={(r) => { done.current = true; nav(r.typeId ? `/catalog/category/${r.categoryId}/type/${r.typeId}` : `/catalog/category/${r.categoryId}`, { replace: true }) }} /></div>
}
export function NewSubcategoryPage() {
  const nav = useNavigate()
  const { categoryId = '' } = useParams()
  const done = useRef(false)
  return <div data-testid="new-subcategory-page"><PageHeader title="New subcategory" back={<BackBtn to={`/catalog/category/${categoryId}`} />} /><QuickTaxonomySheet open mode="subcategory" preselectedCategoryId={categoryId} onClose={() => { if (!done.current) nav(-1) }} onDone={(r) => { done.current = true; nav(r.typeId ? `/catalog/category/${categoryId}/type/${r.typeId}` : `/catalog/category/${categoryId}`, { replace: true }) }} /></div>
}
export function AddItemRedirect() {
  const { typeId = '' } = useParams()
  return <Navigate to={`/catalog/item/create?typeId=${typeId}`} replace />
}

export function CategoryDetailPage() {
  const { categoryId = '' } = useParams()
  const nav = useNavigate()
  const cats = useItemCategories()
  const types = useCategoryTypesIndex()
  const items = useCatalogItems()
  const [q, setQ] = useState('')
  const cat = (cats.data ?? []).find((c) => s(c.id) === categoryId)
  const ts = typesForCategory(types.data ?? [], categoryId).filter((t) => !q.trim() || s(t.name).toLowerCase().includes(q.trim().toLowerCase()))
  const countFor = (typeId: string) => (items.data ?? []).filter((i) => s(i.type_id) === typeId).length
  const catItems = (items.data ?? []).filter((i) => s(i.category_id) === categoryId).slice(0, 8)
  if (cats.isLoading || types.isLoading) return <SkeletonList rows={5} />
  if (cats.isError) return <ErrorState message="Could not load subcategories" onRetry={() => void cats.refetch()} />
  return (
    <div data-testid="category-detail-page" className="pb-32">
      <PageHeader title={s(cat?.name) || 'Category'} back={<BackBtn to="/catalog/taxonomy" />} actions={<Button small icon={<Plus className="size-4" />} onClick={() => nav(`/catalog/category/${categoryId}/new-subcategory`)}>Add subcategory</Button>} />
      {catItems.length > 0 && <section className="mb-4"><h2 className="mb-2 font-extrabold">Items (newest snapshot)</h2><div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">{catItems.map((i) => <Link key={s(i.id)} to={`/catalog/item/${s(i.id)}`} className="block truncate px-3.5 py-3 font-semibold">{s(i.name)}</Link>)}</div></section>}
      <div className="mb-3"><Input label="Filter types" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter types" /></div>
      {ts.length === 0 ? <EmptyState title={q.trim() ? 'No matches' : 'No subcategories yet'} message={q.trim() ? 'Try another spelling or clear the filter.' : 'Add a subcategory (type) to organize items under this category.'} action={q.trim() ? <Button onClick={() => setQ('')}>Clear filter</Button> : <Button onClick={() => nav(`/catalog/category/${categoryId}/new-subcategory`)}>Add subcategory</Button>} />
        : <ul className="space-y-2" data-testid="category-types">{ts.map((t) => <li key={s(t.id)}><Link to={`/catalog/category/${categoryId}/type/${s(t.id)}`}><Card className="flex justify-between p-3.5"><span className="font-extrabold">{s(t.name)}</span><span className="text-body">{countFor(s(t.id))} items</span></Card></Link></li>)}</ul>}
    </div>
  )
}

export function TypeItemsPage() {
  const { categoryId = '', typeId = '' } = useParams()
  const bid = useBusinessId()
  const qc = useQueryClient()
  const nav = useNavigate()
  const types = useCategoryTypesIndex()
  const cats = useItemCategories()
  const items = useCatalogItems()
  const [sel, setSel] = useState<string[]>([])
  const [selecting, setSelecting] = useState(false)
  const [moveCat, setMoveCat] = useState('')
  const [moveType, setMoveType] = useState('')
  const type = (types.data ?? []).find((t) => s(t.id) === typeId)
  const rows = (items.data ?? []).filter((i) => s(i.type_id) === typeId)
  const done = () => { invalidateCatalogTaxonomy(qc, bid); setSel([]); setSelecting(false) }
  const del = useMutation({ mutationFn: (ids: string[]) => Promise.all(ids.map((id) => api(bizPath(bid, `/catalog-items/${id}`), { method: 'DELETE' }))), onSuccess: () => { toast.success('Deleted'); done() }, onError: (e) => toast.error(friendlyApiError(e)) })
  const move = useMutation({ mutationFn: () => Promise.all(sel.map((id) => api(bizPath(bid, `/catalog-items/${id}`), { method: 'PATCH', body: { category_id: moveCat, type_id: moveType } }))), onSuccess: () => { toast.success('Items moved'); done() }, onError: (e) => toast.error(friendlyApiError(e)) })
  const remove = async (ids: string[]) => { if (await confirm({ title: ids.length > 1 ? `Delete ${ids.length} items?` : 'Delete item?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true })) del.mutate(ids) }
  const moveTypes = typesForCategory(types.data ?? [], moveCat)
  return (
    <div data-testid="type-items-page" className="pb-32">
      <PageHeader title={s(type?.name) || 'Subcategory'} back={<BackBtn to={`/catalog/category/${categoryId}`} />} actions={<>
        <Button small variant="secondary" onClick={() => { setSelecting((x) => !x); setSel([]) }}>{selecting ? 'Cancel' : 'Select multiple'}</Button>
        <Button small icon={<Plus className="size-4" />} onClick={() => nav(`/catalog/category/${categoryId}/type/${typeId}/add-item`)}>Add item</Button>
      </>} />
      {items.isLoading ? <SkeletonList rows={6} /> : rows.length === 0 ? <EmptyState title="No items yet" message="Add an item to this subcategory." /> : (
        <ul className="space-y-2" data-testid="type-items">{rows.map((i) => { const id = s(i.id); return (
          <li key={id} data-testid="type-item"><Card className="flex items-center gap-3 p-3">
            {selecting && <input type="checkbox" className="size-5" aria-label={`Select ${s(i.name)}`} checked={sel.includes(id)} onChange={() => setSel((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))} />}
            <Link to={`/catalog/item/${id}`} className="min-w-0 flex-1"><span className="block font-extrabold">{s(i.name)}</span><span className="block text-body">{[s(i.item_code), s(i.default_unit)].filter(Boolean).join(' · ')}</span></Link>
            {!selecting && <Button small variant="ghost" onClick={() => void remove([id])}>Delete</Button>}
          </Card></li>) })}</ul>)}
      {selecting && sel.length > 0 && (
        <Card className="mt-4 space-y-3 p-3.5" data-testid="type-move">
          <div className="flex items-center gap-2"><Chip>{sel.length} selected</Chip><Button small variant="danger" onClick={() => void remove(sel)}>Delete</Button></div>
          <Select label="Category" value={moveCat} onChange={(e) => { setMoveCat(e.target.value); setMoveType('') }} placeholder="Choose category" options={(cats.data ?? []).map((c) => ({ value: s(c.id), label: s(c.name) }))} />
          <Select label="Subcategory" value={moveType} onChange={(e) => setMoveType(e.target.value)} placeholder={moveCat ? 'Choose subcategory' : 'Select a category first'} options={moveTypes.map((t) => ({ value: s(t.id), label: s(t.name) }))} />
          <Button block disabled={!moveCat || !moveType} loading={move.isPending} onClick={() => move.mutate()}>Apply move</Button>
        </Card>)}
    </div>
  )
}
