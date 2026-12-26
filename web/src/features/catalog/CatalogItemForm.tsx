/** Ports of catalog_item_create_page.dart (core) and item_edit_page.dart + catalog_item_defaults_edit_form.dart. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { hasHistory } from '@/shell/titleHooks'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { useBrokers, useSuppliers } from '@/features/contacts/contactsApi'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, ErrorState, FieldPair, FormSection, Input, PageHeader, Select, SkeletonList, StickyActions, toast } from '@/ui'
import { unitWord, useTypeMemory } from '@/features/learning/learning'
import { catalogKeys, invalidateCatalogTaxonomy, useCategoryTypesIndex, type Row } from './catalogApi'

const s = (v: unknown) => (v == null ? '' : String(v))
export const PACKAGING_MODES = ['loose_kg', 'wholesale_bag', 'box', 'tin', 'piece'] as const
export type PackagingMode = (typeof PACKAGING_MODES)[number]
export const MODE_LABEL: Record<string, string> = { loose_kg: 'KG (loose)', wholesale_bag: 'BAG', box: 'BOX', tin: 'TIN', piece: 'PIECE' }

export function parseKgFromName(raw: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*KG\b/i.exec(raw.trim())
  const v = m ? Number(m[1]) : NaN
  return Number.isFinite(v) && v > 0 ? v : null
}
export function suggestModeFromName(raw: string): PackagingMode | null {
  const u = raw.toUpperCase().trim()
  if (!u) return null
  if (/\b(BOX|CARTON|CTN)\b/.test(u)) return 'box'
  if (/\bTIN\b/.test(u)) return 'tin'
  if (/\b(PC|PCS|PIECE)\b/.test(u)) return 'piece'
  if (/\b(LOOSE|BULK)\b/.test(u)) return 'loose_kg'
  const kg = parseKgFromName(u)
  if (kg != null && [25, 30, 35, 40, 45, 50, 55].includes(Math.round(kg))) return 'wholesale_bag'
  if (/\b(BAG|SACK)\b/.test(u)) return 'wholesale_bag'
  if (/\d+\s*GM\b/.test(u)) return 'piece'
  if (/\d+\s*LTR\b/.test(u)) return 'tin'
  return null
}
export const catalogUnitForMode = (m: string) => ({ wholesale_bag: 'bag', retail_packet: 'piece', piece: 'piece', loose_kg: 'kg', box: 'box', tin: 'tin' } as Record<string, string>)[m] ?? 'piece'
export const packageTypeForMode = (m: string) => ({ wholesale_bag: 'SACK', loose_kg: 'LOOSE', box: 'BOX', tin: 'TIN' } as Record<string, string>)[m] ?? 'PIECE'
export const normalizeItemCode = (raw: string) => raw.trim().toUpperCase().replace(/\s+/g, '')
export const isValidItemCode = (c: string) => /^[A-Z0-9_-]+$/.test(c)

export function validateCreate(f: { name: string; typeId: string; mode: string }): { name?: string; type?: string } {
  const e: { name?: string; type?: string } = {}
  if (!f.name.trim()) e.name = 'Item name is required.'
  else if (f.mode === 'wholesale_bag' && parseKgFromName(f.name) == null) e.name = 'Bag items need weight in the name (e.g. SUGAR 50KG).'
  if (!f.typeId) e.type = 'Pick a subcategory (required).'
  return e
}
export function validateDefaults(f: { unit: string; name: string; code: string; kg: string }): { name?: string; kg?: string } {
  const e: { name?: string; kg?: string } = {}
  if (!f.name.trim()) e.name = 'Item name is required'
  const code = normalizeItemCode(f.code)
  if (code && !isValidItemCode(code)) e.name ??= 'Use A-Z, 0-9, hyphen, underscore only for item code'
  if (f.unit === 'bag') { const k = Number(f.kg.trim()); if (!f.kg.trim() || !Number.isFinite(k) || k <= 0) e.kg = 'Kg per bag is required when unit is bag' }
  return e
}
const num = (v: string) => { const n = Number(v.trim()); return v.trim() && Number.isFinite(n) ? n : undefined }

export function CatalogItemCreatePage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const nav = useNavigate()
  const [sp] = useSearchParams()
  const types = useCategoryTypesIndex()
  const sups = useSuppliers()
  const bros = useBrokers()
  const [name, setName] = useState('')
  const [typeId, setTypeId] = useState(sp.get('typeId') ?? '')
  const [supplierId, setSupplierId] = useState(sp.get('supplierId') ?? '')
  const [brokerId, setBrokerId] = useState('')
  const [mode, setMode] = useState<PackagingMode>('loose_kg')
  const [modeManual, setModeManual] = useState(false)
  const [code, setCode] = useState('')
  const [hsn, setHsn] = useState('')
  const [buy, setBuy] = useState('')
  const [sell, setSell] = useState('')
  const [errs, setErrs] = useState<{ name?: string; type?: string }>({})
  const [msg, setMsg] = useState<string | null>(null)
  const kind = useTypeMemory(bid, typeId).data
  const save = useMutation({
    mutationFn: (addMore: boolean) => {
      void addMore
      const t = (types.data ?? []).find((x) => s(x.id) === typeId)!
      const c = normalizeItemCode(code)
      return api<Row>(bizPath(bid, '/catalog-items'), { method: 'POST', body: {
        category_id: s(t.category_id), name: name.trim().toUpperCase(), type_id: typeId, default_unit: catalogUnitForMode(mode),
        default_supplier_ids: supplierId ? [supplierId] : [], ...(brokerId ? { default_broker_ids: [brokerId] } : {}),
        ...(hsn.trim() ? { hsn_code: hsn.trim() } : {}), ...(c ? { item_code: c } : {}),
        ...(mode === 'wholesale_bag' && parseKgFromName(name) ? { default_kg_per_bag: parseKgFromName(name) } : {}),
        ...(num(buy) != null ? { default_landing_cost: num(buy) } : {}), ...(num(sell) != null ? { default_selling_cost: num(sell) } : {}),
        package_type: packageTypeForMode(mode),
      } })
    },
    onSuccess: (r, addMore) => {
      invalidateCatalogTaxonomy(qc, bid)
      if (addMore) { toast.success(`Saved "${name.trim().toUpperCase()}". Add another.`); setName(''); setCode(''); setHsn(''); setBuy(''); setSell(''); setMode('loose_kg'); setModeManual(false); return }
      nav(r.id ? `/catalog/item/${s(r.id)}` : '/catalog', { replace: true })
    },
    onError: (e) => setMsg(friendlyApiError(e).toLowerCase().includes('exist') ? 'An item with this name already exists in this subcategory.' : friendlyApiError(e)),
  })
  const submit = (addMore: boolean) => { const v = validateCreate({ name, typeId, mode }); setErrs(v); setMsg(null); if (!v.name && !v.type) save.mutate(addMore) }
  const onName = (v: string) => { setName(v); if (!modeManual) { const g = suggestModeFromName(v); if (g) setMode(g) } }
  return (
    <div data-testid="item-create-page">
      <PageHeader title="New item" back={<BackBtn to="/catalog" />} />
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); submit(false) }}>
        <FormSection title="Item">
        <Input label="Item name *" value={name} onChange={(e) => onName(e.target.value)} placeholder="e.g. SUGAR 50KG" error={errs.name} />
        <Select label="Subcategory *" value={typeId} onChange={(e) => setTypeId(e.target.value)} placeholder="Select subcategory" error={errs.type}
          options={(types.data ?? []).map((t) => ({ value: s(t.id), label: `${s(t.name)}${s(t.category_name) ? ` · ${s(t.category_name)}` : ''}` }))} />
        {kind?.suppliers[0] && kind.suppliers[0].id !== supplierId && (
          <p data-testid="kind-usual" className="flex min-h-11 items-center gap-3 rounded-xl bg-primary-soft px-3.5 text-[15px] leading-5">
            <span className="min-w-0 flex-1">Usually from <b>{kind.suppliers[0].name}</b>{kind.unit ? `, in ${unitWord(2, kind.unit)}` : ''}</span>
            <button type="button" onClick={() => setSupplierId(kind.suppliers[0]!.id)} className="min-h-11 shrink-0 font-semibold text-link">Use supplier</button>
          </p>
        )}
        </FormSection>
        <FormSection title="Packaging and codes">
        <Select label="Stock unit" value={mode} onChange={(e) => { setMode(e.target.value as PackagingMode); setModeManual(true) }} options={PACKAGING_MODES.map((m) => ({ value: m, label: MODE_LABEL[m]! }))} />
        <FieldPair>
        <Input label="Item code" value={code} onChange={(e) => setCode(normalizeItemCode(e.target.value))} />
        <Input label="HSN" value={hsn} onChange={(e) => setHsn(e.target.value)} />
        </FieldPair>
        </FormSection>
        <FormSection title="Source and pricing">
        <Select label="Supplier (optional)" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} placeholder="None" options={(sups.data ?? []).map((x) => ({ value: s(x.id), label: s(x.name) }))} />
        <Select label="Broker (optional)" value={brokerId} onChange={(e) => setBrokerId(e.target.value)} placeholder="None" options={(bros.data ?? []).map((x) => ({ value: s(x.id), label: s(x.name) }))} />
        <FieldPair>
        <Input label="Purchase rate" value={buy} onChange={(e) => setBuy(e.target.value)} inputMode="decimal" />
        <Input label="Selling rate" value={sell} onChange={(e) => setSell(e.target.value)} inputMode="decimal" />
        </FieldPair>
        </FormSection>
        {msg && <p role="alert" className="text-error">{msg}</p>}
        <StickyActions><Button type="submit" block loading={save.isPending}>Create item</Button><Button type="button" variant="secondary" block loading={save.isPending} onClick={() => submit(true)}>Save, add more</Button></StickyActions>
      </form>
    </div>
  )
}

export function ItemEditPage() {
  const { itemId = '' } = useParams()
  const bid = useBusinessId()
  const qc = useQueryClient()
  const nav = useNavigate()
  const fromItem = (useLocation().state as { fromItem?: boolean } | null)?.fromItem === true
  const item = useQuery({ queryKey: ['catalog', bid, 'item', itemId], enabled: !!bid && !!itemId, queryFn: () => api<Row>(bizPath(bid, `/catalog-items/${itemId}`)) })
  if (item.isLoading) return <SkeletonList rows={6} />
  if (item.isError || !item.data) return <ErrorState message="Could not load item" onRetry={() => void item.refetch()} />
  return <EditForm key={itemId} item={item.data} onSaved={() => { void qc.invalidateQueries({ queryKey: ['catalog', bid] }); void qc.invalidateQueries({ queryKey: catalogKeys.items(bid) }); void qc.invalidateQueries({ queryKey: ['stock'] }); if (fromItem && hasHistory()) void nav(-1); else void nav(`/catalog/item/${itemId}`, { replace: true }) }} itemId={itemId} />
}

function EditForm({ item, itemId, onSaved }: { item: Row; itemId: string; onSaved: () => void }) {
  const bid = useBusinessId()
  const [name, setName] = useState(s(item.name))
  const [code, setCode] = useState(s(item.item_code))
  const [hsn, setHsn] = useState(s(item.hsn_code))
  const [tax, setTax] = useState(s(item.tax_percent))
  const [unit, setUnit] = useState(s(item.default_unit))
  const [kg, setKg] = useState(s(item.default_kg_per_bag))
  const [wpt, setWpt] = useState(s(item.default_weight_per_tin))
  const [land, setLand] = useState(s(item.default_landing_cost))
  const [sell, setSell] = useState(s(item.default_selling_cost))
  const [errs, setErrs] = useState<{ name?: string; kg?: string }>({})
  const save = useMutation({
    mutationFn: () => {
      const c = normalizeItemCode(code)
      const kgN = unit === 'bag' ? num(kg) : undefined
      const w = num(wpt)
      return api<Row>(bizPath(bid, `/catalog-items/${itemId}`), { method: 'PATCH', body: {
        name: name.trim(), item_code: c, ...(hsn.trim() ? { hsn_code: hsn.trim() } : {}),
        ...(num(tax) != null ? { tax_percent: num(tax) } : {}), ...(num(land) != null ? { default_landing_cost: num(land) } : {}), ...(num(sell) != null ? { default_selling_cost: num(sell) } : {}),
        default_unit: unit || null,
        ...(unit === 'bag' && kgN && kgN > 0 ? { default_kg_per_bag: kgN } : {}),
        ...(unit === 'box' ? { default_items_per_box: 1 } : {}),
        ...(unit === 'tin' && w && w > 0 ? { default_weight_per_tin: w } : {}),
      } })
    },
    onSuccess: () => { toast.success('Item updated'); onSaved() },
    onError: (e) => { const m = friendlyApiError(e); if (/kg per bag|default_kg_per_bag/i.test(m)) setErrs({ kg: m }); else if (/item name|item code/i.test(m)) setErrs({ name: m }); else toast.error(m) },
  })
  return (
    <div data-testid="item-edit-page">
      <PageHeader title="Edit item" back={<BackBtn history to={`/catalog/item/${itemId}`} />} />
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); const v = validateDefaults({ unit, name, code, kg }); setErrs(v); if (!v.name && !v.kg) save.mutate() }}>
        <FormSection title="Item identity">
        <Input label="Item name" value={name} onChange={(e) => setName(e.target.value)} error={errs.name} />
        <FieldPair>
        <Input label="Item code" value={code} onChange={(e) => setCode(normalizeItemCode(e.target.value))} />
        <Input label="HSN" value={hsn} onChange={(e) => setHsn(e.target.value)} />
        </FieldPair>
        </FormSection>
        <FormSection title="Unit and packaging">
        <Input label="Tax %" value={tax} onChange={(e) => setTax(e.target.value)} inputMode="decimal" hint="e.g. 5" />
        <Select label="Default stock unit" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="— (unspecified)" options={['kg', 'bag', 'box', 'tin', 'piece'].map((u) => ({ value: u, label: u }))} />
        {(unit === 'bag' || kg) && <Input label="Kg per bag" value={kg} onChange={(e) => setKg(e.target.value)} inputMode="decimal" error={errs.kg} />}
        {unit === 'tin' && <Input label="Liters / weight per tin" value={wpt} onChange={(e) => setWpt(e.target.value)} inputMode="decimal" />}
        </FormSection>
        <FormSection title="Default pricing">
        <FieldPair>
        <Input label="Default purchase rate" value={land} onChange={(e) => setLand(e.target.value)} inputMode="decimal" />
        <Input label="Default selling rate" value={sell} onChange={(e) => setSell(e.target.value)} inputMode="decimal" />
        </FieldPair>
        </FormSection>
        <StickyActions><Button type="submit" block loading={save.isPending}>Save</Button></StickyActions>
      </form>
    </div>
  )
}
