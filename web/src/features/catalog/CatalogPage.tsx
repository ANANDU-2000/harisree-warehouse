/** Port of catalog_page.dart (route /catalog): category list with fuzzy search, rename, delete, add category. */
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ChevronRight, Package, Plus, QrCode, Shapes, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { catalogFuzzyRank } from '@/lib/fuzzy'
import { Button, confirm, EmptyState, ErrorState, Sheet, SkeletonList, toast } from '@/ui'
import { deleteItemCategory, highlightParts, invalidateCatalogTaxonomy, typeCountForCategory, updateItemCategory, useCatalogItems, useCategoryTypesIndex, useItemCategories } from './catalogApi'
import { QuickTaxonomySheet } from './QuickTaxonomySheet'

const SEARCH_DEBOUNCE_MS = 150

function Hi({ text, q }: { text: string; q: string }) {
  return <>{highlightParts(text, q).map((p, i) => (p.hit ? <mark key={i} className="rounded bg-primary-soft px-0.5 font-black text-primary">{p.text}</mark> : <span key={i}>{p.text}</span>))}</>
}

export default function CatalogPage() {
  const bid = useBusinessId()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const cats = useItemCategories()
  const items = useCatalogItems()
  const types = useCategoryTypesIndex()
  const [typing, setTyping] = useState('')
  const [q, setQ] = useState('')
  const [add, setAdd] = useState(false)
  const [menu, setMenu] = useState<{ id: string; name: string } | null>(null)
  const [rename, setRename] = useState<{ id: string; name: string } | null>(null)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { const t = setTimeout(() => setQ(typing), SEARCH_DEBOUNCE_MS); return () => clearTimeout(t) }, [typing])

  const list = useMemo(() => cats.data ?? [], [cats.data])
  const trimmed = q.trim()
  const minScore = trimmed.length <= 1 ? 10 : 38
  const display = useMemo(() => (trimmed ? catalogFuzzyRank(trimmed, list, (c) => String(c.name ?? ''), { minScore, limit: 500 }) : list), [list, trimmed, minScore])
  const suggestions = useMemo(() => (trimmed ? catalogFuzzyRank(trimmed, list, (c) => String(c.name ?? ''), { minScore, limit: 6 }) : []), [list, trimmed, minScore])
  const itemCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const it of items.data ?? []) { const k = String(it.category_id ?? ''); m.set(k, (m.get(k) ?? 0) + 1) }
    return m
  }, [items.data])
  const clear = () => { setTyping(''); setQ('') }
  const reload = () => { void cats.refetch(); void items.refetch(); void types.refetch() }

  const saveRename = async () => {
    if (!rename || !newName.trim() || busy) return
    setBusy(true)
    try { await updateItemCategory(bid, rename.id, newName.trim()); invalidateCatalogTaxonomy(qc, bid); toast.success('Saved'); setRename(null) } catch (e) { toast.error(friendlyApiError(e)) } finally { setBusy(false) }
  }
  const remove = async (c: { id: string; name: string }) => {
    if (!(await confirm({ title: 'Delete category?', message: `Delete “${c.name}”? It must have no items.`, confirmLabel: 'Delete', danger: true }))) return
    try { await deleteItemCategory(bid, c.id); invalidateCatalogTaxonomy(qc, bid); toast.success('Category deleted') } catch (e) { toast.error(friendlyApiError(e)) }
  }

  let body
  if (cats.isLoading) body = <SkeletonList rows={6} />
  else if (cats.isError) body = <ErrorState message="Could not load categories. Check your connection, then retry." onRetry={reload} />
  else if (display.length === 0) body = (
    <div data-testid="catalog-empty"><EmptyState title={list.length === 0 ? 'No categories yet' : 'No matches'}
      message={list.length === 0 ? 'Add a category, then subcategories and items — all from this catalog.' : 'Try a different spelling or clear search.'}
      action={<Button variant="secondary" onClick={() => (list.length === 0 ? setAdd(true) : clear())}>{list.length === 0 ? 'Add category' : 'Clear search'}</Button>} /></div>
  )
  else body = (
    <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2" data-testid="catalog-list">
      {display.map((c) => {
        const id = String(c.id ?? ''), name = String(c.name ?? '')
        const sub = types.data ? typeCountForCategory(types.data, id) : -1
        return (
          <li key={id} data-testid="catalog-category" className="flex items-center gap-2 rounded-2xl border border-border bg-card pr-1">
            <button type="button" className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left" onClick={() => void navigate(`/catalog/category/${id}`)}>
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-soft font-extrabold text-primary">{name ? name[0]!.toUpperCase() : '?'}</span>
              <span className="min-w-0 flex-1">
                <span data-testid="catalog-category-name" className="block truncate text-base font-extrabold text-text"><Hi text={name} q={trimmed} /></span>
                <span className="block text-xs text-muted">{sub < 0 ? '…' : sub} {sub === 1 ? 'subcategory' : 'subcategories'} · {itemCounts.get(id) ?? 0} items</span>
              </span>
            </button>
            <button type="button" aria-label={`Actions for ${name}`} className="grid size-10 place-items-center rounded-full text-lg font-bold text-muted hover:bg-surface2" onClick={() => setMenu({ id, name })}>⋮</button>
            <ChevronRight className="size-5 text-muted" />
          </li>
        )
      })}
    </ul>
  )

  return (
    <div className="mx-auto w-full max-w-5xl pb-24" data-testid="catalog-page">
      <header className="flex items-center gap-1 pb-2">
        <button type="button" aria-label="Back" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={() => void navigate(-1)}><ArrowLeft className="size-5" /></button>
        <h1 className="min-w-0 flex-1 text-xl font-extrabold text-text">Catalog</h1>
        <button type="button" aria-label="Quick categories" title="Quick categories" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={() => void navigate('/catalog/taxonomy')}><Shapes className="size-5" /></button>
        <button type="button" aria-label="Stock list" title="Stock list" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={() => void navigate('/stock')}><Package className="size-5" /></button>
        <button type="button" aria-label="Scan barcode" title="Scan barcode" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={() => void navigate('/barcode/scan')}><QrCode className="size-5" /></button>
      </header>
      <label className="flex flex-col gap-1 text-sm font-medium text-body">Search categories
        <span className="flex min-h-12 items-center gap-2 rounded-md border border-border bg-card px-3">
          <input aria-label="Search categories" placeholder="Search categories (fuzzy)" value={typing} onChange={(e) => setTyping(e.target.value)} className="min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-muted focus:outline-none" />
          {typing && <button type="button" aria-label="Clear search" onClick={clear}><X className="size-5 text-muted" /></button>}
        </span>
      </label>
      {trimmed && cats.isError && <div className="pt-2"><ErrorState message="Could not load search suggestions. Check your connection, then retry." onRetry={() => void cats.refetch()} /></div>}
      {trimmed && suggestions.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-2" data-testid="catalog-suggestions">
          {suggestions.map((c) => <button key={String(c.id)} type="button" className="rounded-full border border-border bg-card px-3 py-1 text-sm font-semibold text-body" onClick={() => void navigate(`/catalog/category/${String(c.id)}`)}>{String(c.name ?? '')}</button>)}
        </div>
      )}
      <div className="pt-3">{body}</div>
      <button type="button" data-testid="catalog-add-category" onClick={() => setAdd(true)} className="fixed bottom-20 right-4 z-10 inline-flex min-h-12 items-center gap-2 rounded-full bg-primary px-5 font-bold text-white shadow-lg lg:bottom-6"><Plus className="size-5" />Add category</button>
      <QuickTaxonomySheet open={add} onClose={() => setAdd(false)} />
      <Sheet open={!!menu} onClose={() => setMenu(null)} title={menu?.name ?? ''}>
        <div className="flex flex-col pb-2">
          <button type="button" className="min-h-12 rounded-xl px-3 text-left text-base hover:bg-surface2" onClick={() => { if (menu) { setRename(menu); setNewName(menu.name) } setMenu(null) }}>Rename</button>
          <button type="button" className="min-h-12 rounded-xl px-3 text-left text-base text-error hover:bg-error-bg" onClick={() => { const m = menu; setMenu(null); if (m) void remove(m) }}>Delete</button>
        </div>
      </Sheet>
      <Sheet open={!!rename} onClose={() => setRename(null)} title="Rename category" footer={<Button block loading={busy} disabled={!newName.trim()} onClick={() => void saveRename()}>Save</Button>}>
        <input autoFocus aria-label="Category name" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void saveRename() }} className="min-h-12 w-full rounded-md border border-border bg-card px-3 text-base text-text focus:border-primary focus:outline-none" />
      </Sheet>
    </div>
  )
}
