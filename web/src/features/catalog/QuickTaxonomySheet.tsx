/** Port of quick_catalog_taxonomy_sheet.dart: New category (+ optional first subcategory) or New subcategory. */
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { catalogFuzzyRank } from '@/lib/fuzzy'
import { Button, confirm, Sheet, toast } from '@/ui'
import { createCategoryType, createItemCategory, invalidateCatalogTaxonomy, listCategoryTypesIndex, listItemCategories, typesForCategory, useItemCategories, type Row } from './catalogApi'

export interface TaxonomyResult { categoryId: string; categoryName: string; typeId?: string; typeName?: string }
const nm = (r: Row) => String(r.name ?? '')
const field = 'min-h-12 rounded-md border bg-card px-3 text-base text-text focus:border-primary focus:outline-none'

export function QuickTaxonomySheet({ open, onClose, onDone, mode = 'category', preselectedCategoryId }: {
  open: boolean; onClose: () => void; onDone?: (r: TaxonomyResult) => void; mode?: 'category' | 'subcategory'; preselectedCategoryId?: string
}) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const subOnly = mode === 'subcategory'
  const cats = useItemCategories()
  const [cat, setCat] = useState('')
  const [sub, setSub] = useState('')
  const [catId, setCatId] = useState('')
  const [saving, setSaving] = useState(false)
  const [touched, setTouched] = useState(false)
  useEffect(() => { if (open) { setCat(''); setSub(''); setCatId(preselectedCategoryId ?? ''); setTouched(false); setSaving(false) } }, [open, preselectedCategoryId])

  const similar = async (title: string, label: string, list: Row[]) => {
    const hits = catalogFuzzyRank(label, list, nm, { minScore: 86, limit: 4 })
    if (!hits.length) return true
    const sample = hits.map(nm).filter(Boolean).slice(0, 2).join('", "')
    return confirm({ title, message: sample ? `Close matches include "${sample}". Create "${label}" anyway?` : `A close name match exists. Create "${label}" anyway?`, confirmLabel: 'Create' })
  }
  const save = async () => {
    if (saving) return
    const catName = subOnly ? '' : cat.trim()
    const subName = sub.trim()
    if ((!subOnly && !catName) || (subOnly && !subName) || (subOnly && !catId)) { setTouched(true); return }
    setSaving(true)
    try {
      let id = catId
      if (!subOnly) {
        const list = await qc.fetchQuery({ queryKey: ['catalog', bid, 'categories'], queryFn: () => listItemCategories(bid), staleTime: 60_000 })
        if (!(await similar('Similar category exists', catName, list))) return
        id = String((await createItemCategory(bid, catName)).id ?? '')
        if (!id) throw new Error('Category created but id missing')
      }
      let typeId: string | undefined, typeName: string | undefined
      if (subName) {
        const types = typesForCategory(await qc.fetchQuery({ queryKey: ['catalog', bid, 'types-index'], queryFn: () => listCategoryTypesIndex(bid), staleTime: 0 }), id)
        if (!(await similar('Similar subcategory exists', subName, types))) return
        const t = await createCategoryType(bid, id, subName)
        typeId = String(t.id ?? ''); typeName = String(t.name ?? subName)
      }
      invalidateCatalogTaxonomy(qc, bid)
      const catLabel = subOnly ? nm((cats.data ?? []).find((c) => String(c.id) === id) ?? {}) : catName
      onDone?.({ categoryId: id, categoryName: catLabel || catName || 'Category', typeId, typeName })
      onClose()
    } catch (e) { toast.error(friendlyApiError(e)) } finally { setSaving(false) }
  }
  const errCat = touched && !subOnly && !cat.trim()
  const errSub = touched && subOnly && !sub.trim()
  const errPick = touched && subOnly && !catId
  return (
    <Sheet open={open} onClose={onClose} title={subOnly ? 'New subcategory' : 'New category'}
      footer={<div className="flex flex-col gap-2"><Button block loading={saving} onClick={() => void save()}>{subOnly ? 'Create subcategory' : 'Create'}</Button><Button block variant="ghost" disabled={saving} onClick={onClose}>Cancel</Button></div>}>
      <div className="flex flex-col gap-3" data-testid="quick-taxonomy">
        <p className="text-sm text-muted">{subOnly ? 'Pick a category, then name the subcategory (type).' : 'Add a category. Optionally add the first subcategory now.'}</p>
        {subOnly ? (
          cats.isError ? <p className="text-sm text-error">Could not load categories. <button type="button" className="font-semibold underline" onClick={() => void cats.refetch()}>Retry</button></p>
          : (cats.data ?? []).length === 0 && !cats.isLoading ? <p className="text-sm text-muted">Create a category first from this screen.</p>
          : (
            <label className="flex flex-col gap-1 text-sm font-medium text-body">Category
              <select aria-label="Category" disabled={saving} value={catId} onChange={(e) => setCatId(e.target.value)} className={`${field} ${errPick ? 'border-error' : 'border-border'}`}>
                <option value="">Select…</option>
                {(cats.data ?? []).map((c) => <option key={String(c.id)} value={String(c.id)}>{nm(c) || '—'}</option>)}
              </select>
              {errPick && <span className="text-xs text-error">Select a category</span>}
            </label>
          )
        ) : (
          <label className="flex flex-col gap-1 text-sm font-medium text-body">Category name
            <input autoFocus aria-label="Category name" disabled={saving} value={cat} onChange={(e) => setCat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} className={`${field} ${errCat ? 'border-error' : 'border-border'}`} />
            {errCat && <span className="text-xs text-error">Enter a name</span>}
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm font-medium text-body">{subOnly ? 'Subcategory name' : 'Subcategory (optional)'}
          <input aria-label={subOnly ? 'Subcategory name' : 'Subcategory (optional)'} disabled={saving} value={sub} onChange={(e) => setSub(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} className={`${field} ${errSub ? 'border-error' : 'border-border'}`} />
          {errSub && <span className="text-xs text-error">Enter a name</span>}
        </label>
      </div>
    </Sheet>
  )
}
