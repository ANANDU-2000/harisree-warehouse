/** Port of batch_item_create_page.dart (/supplier/:id/batch-items and /catalog/quick-add). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { BackBtn } from '@/features/contacts/BackBtn'
import { Button, Card, Input, PageHeader, Select, StickyActions, toast } from '@/ui'
import { catalogUnitForMode, MODE_LABEL, PACKAGING_MODES, packageTypeForMode, parseKgFromName } from './CatalogItemForm'

type Obj = Record<string, unknown>
interface Line { name: string; categoryId: string; typeId: string; mode: string }
const blank = (): Line => ({ name: '', categoryId: '', typeId: '', mode: 'loose_kg' })

export function buildBatchPayload(lines: Line[], supplierId: string): { items?: Obj[]; error?: string } {
  const items: Obj[] = []
  for (const l of lines) {
    const name = l.name.trim().toUpperCase()
    if (!name) continue
    if (!l.typeId) return { error: 'Each row needs a subcategory (type).' }
    const unit = catalogUnitForMode(l.mode)
    const kg = unit === 'bag' ? parseKgFromName(name) : null
    if (unit === 'bag' && (!kg || kg <= 0)) return { error: `Bag items need weight in name (e.g. 50KG): "${name}".` }
    items.push({ name, type_id: l.typeId, default_unit: unit, package_type: packageTypeForMode(l.mode), ...(unit === 'bag' ? { default_kg_per_bag: kg } : {}), ...(supplierId ? { default_supplier_ids: [supplierId] } : {}) })
  }
  return items.length ? { items } : { error: 'Add at least one item name.' }
}

function TypeSelect({ categoryId, value, onChange }: { categoryId: string; value: string; onChange: (v: string) => void }) {
  const bid = useBusinessId()
  const types = useQuery({ queryKey: ['catalog', bid, 'types', categoryId], enabled: !!bid && !!categoryId, queryFn: () => api<Obj[]>(bizPath(bid, `/item-categories/${categoryId}/category-types`)) })
  return <Select label="Subcategory *" placeholder="Select type" value={value} onChange={(e) => onChange(e.target.value)} options={(types.data ?? []).map((t) => ({ value: String(t.id), label: String(t.name) }))} />
}

export default function BatchItemsPage() {
  const { supplierId: pathSup } = useParams()
  const [sp] = useSearchParams()
  const supplierId = pathSup ?? sp.get('defaultSupplierId') ?? ''
  const bid = useBusinessId()
  const qc = useQueryClient()
  const nav = useNavigate()
  const [lines, setLines] = useState<Line[]>([blank()])
  const cats = useQuery({ queryKey: ['catalog', bid, 'cats'], enabled: !!bid, queryFn: () => api<Obj[]>(bizPath(bid, '/item-categories')) })
  const set = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...p } : l)))
  const save = useMutation({
    mutationFn: (items: Obj[]) => api<Obj>(bizPath(bid, '/catalog-items/batch'), { method: 'POST', body: { items } }),
    onSuccess: (out, items) => {
      const codes = ((out.items as Obj[]) ?? []).map((m) => String(m.item_code ?? '').trim()).filter(Boolean)
      const hint = codes.length ? ` · ${codes.slice(0, 3).join(', ')}${codes.length > 3 ? ` +${codes.length - 3} more` : ''}` : ''
      toast.success(`Created ${String(out.created ?? items.length)} item(s)${out.skipped != null ? ` · skipped ${String(out.skipped)}` : ''}${hint}`)
      void qc.invalidateQueries({ queryKey: ['catalog', bid] }); void qc.invalidateQueries({ queryKey: ['stock', bid] })
      nav(-1)
    },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const submit = () => { const r = buildBatchPayload(lines, supplierId); if (r.error) toast.error(r.error); else save.mutate(r.items!) }
  return (
    <div data-testid="batch-items-page" className="mx-auto max-w-3xl">
      <PageHeader title="Batch add items" back={<BackBtn to={supplierId ? `/supplier/${supplierId}` : '/catalog'} />} />
      <p className="mb-3 text-sm text-muted">{supplierId ? 'New items are linked to this supplier. ' : ''}Duplicates in the same subcategory are skipped on the server.</p>
      <div className="space-y-3">{lines.map((l, i) => (
        <Card key={i} className="space-y-3 p-4" data-testid="batch-line">
          <div className="flex items-center"><span className="flex-1 font-extrabold">Item {i + 1}</span>{lines.length > 1 && <Button small variant="ghost" onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>Remove</Button>}</div>
          <div className="grid gap-3 tablet:grid-cols-2"><Input label="Item name" value={l.name} onChange={(e) => set(i, { name: e.target.value })} />
          <Select label="Category *" placeholder="Select" value={l.categoryId} onChange={(e) => set(i, { categoryId: e.target.value, typeId: '' })} options={(cats.data ?? []).map((c) => ({ value: String(c.id), label: String(c.name) }))} />
          <TypeSelect categoryId={l.categoryId} value={l.typeId} onChange={(v) => set(i, { typeId: v })} />
          <Select label="Unit" value={l.mode} onChange={(e) => set(i, { mode: e.target.value })} options={PACKAGING_MODES.map((m) => ({ value: m, label: MODE_LABEL[m] ?? m }))} /></div>
        </Card>))}</div>
      <Button block variant="ghost" className="my-3" onClick={() => setLines((ls) => [...ls, blank()])}>Add another item</Button>
      <StickyActions><Button block loading={save.isPending} onClick={submit}>Save items</Button></StickyActions>
    </div>
  )
}

/** /catalog/quick-add renders the item create screen with defaults (app_router.dart). */
import { Navigate } from 'react-router'
export function QuickAddRedirect() {
  const [sp] = useSearchParams()
  const q = new URLSearchParams()
  const sup = sp.get('defaultSupplierId'); if (sup) q.set('supplierId', sup)
  return <Navigate to={`/catalog/item/create${q.size ? `?${q}` : ''}`} replace />
}
