/** Ports of catalog_taxonomy_hub_page, catalog_add_category/subcategory pages, catalog_category_detail_page, catalog_type_items_page, catalog_add_item_page. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, LayoutGrid, Plus, Trash2 } from '@/ui/icons'
import { useMemo, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, EmptyState, ErrorState, HeaderAction, ListCard, PageHeader, RowText, SearchField, SectionTitle, Select, SkeletonList, confirm, toast } from '@/ui'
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
    <div data-testid="taxonomy-page" className="mx-auto max-w-3xl">
      <PageHeader title="Categories" back={<BackBtn to="/settings" />} actions={<HeaderAction variant="secondary" className="max-tablet:border-0 max-tablet:shadow-none" label="Full catalog" icon={<LayoutGrid className="size-5" />} onClick={() => nav('/catalog')} />} />
      <div className="mb-3 flex items-center gap-2">
        <SearchField label="Search categories" value={q} onChange={setQ} />
        <Button className="h-12 !min-h-12 shrink-0 px-3 tablet:px-4" icon={<Plus className="size-5" />} onClick={() => setAdding(true)}><span className="max-tablet:sr-only">Add category</span></Button>
      </div>
      {cats.isLoading ? <SkeletonList rows={6} /> : cats.isError ? <ErrorState message="Could not load categories" onRetry={() => void cats.refetch()} />
        : list.length === 0 ? <EmptyState title={q.trim() ? 'No matches' : 'No categories yet'} message={q.trim() ? 'Try another spelling, or clear search.' : 'Categories group your items. Add the first one.'} />
        : <ListCard>{list.map((c) => {
          const id = s(c.id); const ts = typesForCategory(types.data ?? [], id); const on = open === id
          return (
            <li key={id} data-testid="taxonomy-category">
              <button aria-expanded={on} className="flex min-h-14 w-full items-center gap-2 px-4 py-2 text-left hover:bg-surface2" onClick={() => setOpen(on ? null : id)}>
                <RowText title={s(c.name)} sub={`${ts.length} ${ts.length === 1 ? 'subcategory' : 'subcategories'}`} />
                <ChevronDown className={`size-5 shrink-0 text-muted transition-transform ${on ? 'rotate-180' : ''}`} />
              </button>
              {on && <div className="border-t border-border bg-bg pb-3 pl-4">
                {ts.length === 0 ? <p className="py-3 text-sm text-muted">No subcategories yet</p> : <div className="divide-y divide-border">{ts.map((t) => <Link key={s(t.id)} className="flex min-h-12 items-center gap-2 pr-4 text-[15px] text-text" to={`/catalog/category/${id}/type/${s(t.id)}`}><span className="min-w-0 flex-1 truncate">{s(t.name)}</span><ChevronRight className="size-4 text-muted" /></Link>)}</div>}
                <div className="flex flex-wrap gap-2 pt-2 pr-4"><Button small variant="secondary" className="px-3.5" onClick={() => nav(`/catalog/category/${id}/new-subcategory`)}>Add subcategory</Button><Button small variant="ghost" className="px-3.5" onClick={() => nav(`/catalog/category/${id}`)}>Open category</Button></div></div>}
            </li>)
        })}</ListCard>}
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
  const allTypes = typesForCategory(types.data ?? [], categoryId)
  const needle = q.trim().toLowerCase()
  const ts = allTypes.filter((t) => !needle || s(t.name).toLowerCase().includes(needle))
  const countFor = (typeId: string) => (items.data ?? []).filter((i) => s(i.type_id) === typeId).length
  const catItems = (items.data ?? []).filter((i) => s(i.category_id) === categoryId && (!needle || s(i.name).toLowerCase().includes(needle) || s(i.item_code).toLowerCase().includes(needle)))
  if (cats.isLoading || types.isLoading) return <SkeletonList rows={5} />
  if (cats.isError) return <ErrorState message="Could not load subcategories" onRetry={() => void cats.refetch()} />
  return (
    <div data-testid="category-detail-page" className="mx-auto max-w-3xl pb-8">
      <PageHeader title={s(cat?.name) || 'Category'} back={<BackBtn to="/catalog/taxonomy" />} actions={<HeaderAction label="Add subcategory" icon={<Plus className="size-5" />} onClick={() => nav(`/catalog/category/${categoryId}/new-subcategory`)} />} />
      <SearchField className="mb-3" label="Search this category" value={q} onChange={setQ} placeholder="Search" />
      {ts.length === 0 && catItems.length > 0 ? null : ts.length === 0 ? <EmptyState title={q.trim() ? 'No matches' : 'No subcategories yet'} message={q.trim() ? 'Try another spelling or clear the filter.' : 'Add a subcategory (type) to organize items under this category.'} action={q.trim() ? <Button onClick={() => setQ('')}>Clear filter</Button> : undefined} />
        : <ListCard data-testid="category-types">{ts.map((t) => { const n = countFor(s(t.id)); return <li key={s(t.id)}><Link to={`/catalog/category/${categoryId}/type/${s(t.id)}`} className="flex min-h-14 items-center gap-2 px-4 py-2 hover:bg-surface2 active:bg-surface2"><RowText title={s(t.name)} sub={`${n} ${n === 1 ? 'item' : 'items'}`} /><ChevronRight className="size-4 shrink-0 text-muted" /></Link></li> })}</ListCard>}
      {catItems.length > 0 && <><SectionTitle>Items in this category</SectionTitle><ListCard>{catItems.map((i) => <li key={s(i.id)}><Link to={`/catalog/item/${s(i.id)}`} className="flex min-h-12 items-center gap-2 px-4 text-[15px] text-text hover:bg-surface2"><span className="min-w-0 flex-1 truncate">{s(i.name)}</span><ChevronRight className="size-4 shrink-0 text-muted" /></Link></li>)}</ListCard></>}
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
  const [q, setQ] = useState('')
  const all = (items.data ?? []).filter((i) => s(i.type_id) === typeId)
  const needle = q.trim().toLowerCase()
  const rows = all.filter((i) => !needle || s(i.name).toLowerCase().includes(needle) || s(i.item_code).toLowerCase().includes(needle))
  const done = () => { invalidateCatalogTaxonomy(qc, bid); setSel([]); setSelecting(false) }
  const del = useMutation({ mutationFn: (ids: string[]) => Promise.all(ids.map((id) => api(bizPath(bid, `/catalog-items/${id}`), { method: 'DELETE' }))), onSuccess: () => { toast.success('Deleted'); done() }, onError: (e) => toast.error(friendlyApiError(e)) })
  const move = useMutation({ mutationFn: () => Promise.all(sel.map((id) => api(bizPath(bid, `/catalog-items/${id}`), { method: 'PATCH', body: { category_id: moveCat, type_id: moveType } }))), onSuccess: () => { toast.success('Items moved'); done() }, onError: (e) => toast.error(friendlyApiError(e)) })
  const remove = async (ids: string[]) => { if (await confirm({ title: ids.length > 1 ? `Delete ${ids.length} items?` : 'Delete item?', message: 'This cannot be undone.', confirmLabel: 'Delete', danger: true })) del.mutate(ids) }
  const moveTypes = typesForCategory(types.data ?? [], moveCat)
  return (
    <div data-testid="type-items-page" className="mx-auto max-w-3xl pb-8">
      <PageHeader title={s(type?.name) || 'Subcategory'} back={<BackBtn to={`/catalog/category/${categoryId}`} />} actions={<>
        {all.length > 0 && (selecting ? <Button small variant="ghost" className="px-3" onClick={() => { setSelecting(false); setSel([]) }}>Cancel</Button> : <Button small variant="ghost" className="px-3" aria-label="Select multiple" onClick={() => setSelecting(true)}>Select</Button>)}
        <HeaderAction label="Add item" icon={<Plus className="size-5" />} onClick={() => nav(`/catalog/category/${categoryId}/type/${typeId}/add-item`)} />
      </>} />
      {all.length > 0 && <SearchField className="mb-3" label="Search items" value={q} onChange={setQ} placeholder="Search" />}
      {items.isLoading ? <SkeletonList rows={6} /> : rows.length === 0 ? <EmptyState title={needle ? 'No matches' : 'No items yet'} message={needle ? 'Try another name or code.' : 'Add an item to this subcategory.'} /> : (
        <ListCard data-testid="type-items">{rows.map((i) => { const id = s(i.id); const text = <RowText title={s(i.name)} sub={[s(i.item_code), s(i.default_unit)].filter(Boolean).join(' · ')} />; return (
          <li key={id} data-testid="type-item" className="flex items-center gap-1 pr-1">
            {selecting
              ? <label className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-2"><input type="checkbox" className="size-5" aria-label={`Select ${s(i.name)}`} checked={sel.includes(id)} onChange={() => setSel((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))} />{text}</label>
              : <><Link to={`/catalog/item/${id}`} className="flex min-h-14 min-w-0 flex-1 items-center py-2 pl-4 active:opacity-70">{text}</Link>
                <button type="button" aria-label={`Delete ${s(i.name)}`} className="grid size-11 shrink-0 place-items-center text-muted hover:text-error" onClick={() => void remove([id])}><Trash2 className="size-5" /></button></>}
          </li>) })}</ListCard>)}
      {selecting && sel.length > 0 && (
        <Card className="mt-4 space-y-3 p-3.5" data-testid="type-move">
          <div className="flex items-center gap-2"><b className="flex-1">{sel.length} selected</b><Button small variant="danger" onClick={() => void remove(sel)}>Delete</Button></div>
          <Select label="Category" value={moveCat} onChange={(e) => { setMoveCat(e.target.value); setMoveType('') }} placeholder="Choose category" options={(cats.data ?? []).map((c) => ({ value: s(c.id), label: s(c.name) }))} />
          <Select label="Subcategory" value={moveType} onChange={(e) => setMoveType(e.target.value)} placeholder={moveCat ? 'Choose subcategory' : 'Select a category first'} options={moveTypes.map((t) => ({ value: s(t.id), label: s(t.name) }))} />
          <Button block disabled={!moveCat || !moveType} loading={move.isPending} onClick={() => move.mutate()}>Apply move</Button>
        </Card>)}
    </div>
  )
}
