/** Ports: stock_audit_session_page, stock_audit_summary_page, stock_missing_labels_page, barcode_quick_create_page, public_item_scan_page. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { ApiError, api, bizPath } from '@/api/client'
import { useBusinessId, useIsStaff, useSession } from '@/auth/session'
import { saveIntendedProtectedRoute } from '@/auth/intendedRoute'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { formatStockQtyForUnit, shortRelative, statusLabel, statusTone, TONE_TEXT } from '@/features/stock/stockList'
import { parseKgFromName, normalizeItemCode, isValidItemCode, MODE_LABEL, PACKAGING_MODES, catalogUnitForMode } from '@/features/catalog/CatalogItemForm'
import { Printer, ScanLine } from '@/ui/icons'
import { Button, EmptyState, ErrorState, HeaderAction, Input, ListCard, PageHeader, RowText, SectionTitle, Segmented, Select, SkeletonList, StatStrip, StickyActions, toast } from '@/ui'
import { assignBarcode, type Obj } from './barcodeApi'

const s = (v: unknown) => (v == null ? '' : String(v))
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

/* ---------- stock audit ---------- */
export const auditCounts = (lines: Obj[]) => { let matched = 0, mismatch = 0; for (const l of lines) { if (Math.abs(num(l.difference_qty)) < 0.01) matched++; else mismatch++ } return { matched, mismatch } }

export function AuditSessionPage() {
  const bid = useBusinessId(); const nav = useNavigate(); const qc = useQueryClient()
  const q = useQuery({ queryKey: ['stock', bid, 'audit-active'], enabled: !!bid, queryFn: () => api<Obj | null>(bizPath(bid, '/stock-audits/active')) })
  const start = useMutation({ mutationFn: () => api<Obj>(bizPath(bid, '/stock-audits'), { method: 'POST', body: { notes: '', items: [] } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['stock', bid, 'audit-active'] }), onError: (e) => toast.error(friendlyApiError(e)) })
  const end = useMutation({ mutationFn: (id: string) => api(bizPath(bid, `/stock-audits/${id}/complete`), { method: 'POST', body: {} }).then(() => id), onSuccess: (id) => { void qc.invalidateQueries({ queryKey: ['stock', bid] }); nav(`/barcode/audit-summary?id=${id}`, { replace: true }) }, onError: (e) => toast.error(friendlyApiError(e)) })
  const audit = q.data ?? null
  const lines = ((audit?.items as Obj[]) ?? [])
  const { matched, mismatch } = auditCounts(lines)
  return (
    <div data-testid="audit-session-page" className="mx-auto max-w-3xl">
      <PageHeader title="Stock audit" actions={audit ? <HeaderAction label="Scan next" icon={<ScanLine className="size-5" />} onClick={() => nav('/barcode/scan')} /> : undefined} />
      {q.isLoading ? <SkeletonList rows={5} /> : q.isError ? <ErrorState message="Could not load audit" onRetry={() => void q.refetch()} />
        : !audit ? <EmptyState title="No active audit" message="Start a session to scan and match warehouse stock." action={<Button loading={start.isPending} onClick={() => start.mutate()}>Start audit session</Button>} />
        : <>
          <StatStrip className="mb-3" items={[{ label: 'Scanned', value: lines.length }, { label: 'Matched', value: matched, tone: 'text-success' }, { label: 'Mismatch', value: mismatch, tone: mismatch ? 'text-error' : undefined }]} />
          {lines.length === 0 ? <p className="py-8 text-center text-sm text-muted">Nothing counted yet. Tap Scan next to count the first item.</p>
            : <ListCard className="mb-3">{lines.map((l, i) => { const d = num(l.difference_qty); return (
              <li key={s(l.item_id) || i} data-testid="audit-line" className="flex min-h-14 items-center gap-2 px-4 py-2"><RowText wrap title={s(l.item_name) || `Item ${s(l.item_id).slice(0, 8)}`} sub={`System ${s(l.system_qty)} → counted ${s(l.counted_qty)}`} /><span className={`shrink-0 text-sm font-bold ${d === 0 ? 'text-success' : 'text-error'}`}>{d === 0 ? 'OK' : `Difference ${d}`}</span></li>) })}</ListCard>}
          <StickyActions><Button block loading={end.isPending} onClick={() => end.mutate(s(audit.id))}>End audit &amp; review</Button></StickyActions></>}
    </div>
  )
}

export function AuditSummaryPage() {
  const bid = useBusinessId(); const nav = useNavigate(); const [sp] = useSearchParams(); const id = sp.get('id') ?? ''
  const q = useQuery({ queryKey: ['stock', bid, 'audit', id], enabled: !!bid && !!id, queryFn: () => api<Obj>(bizPath(bid, `/stock-audits/${id}`)) })
  if (!id) return <div data-testid="audit-summary-page"><PageHeader title="Audit summary" /><EmptyState title="No audit chosen" message="Open a stock audit first, then finish it to see its summary." action={<Button onClick={() => nav('/barcode/audit-session')}>Open stock audit</Button>} /></div>
  const lines = ((q.data?.items as Obj[]) ?? [])
  const bad = lines.filter((l) => Math.abs(num(l.difference_qty)) >= 0.01); const ok = lines.filter((l) => Math.abs(num(l.difference_qty)) < 0.01)
  return (
    <div data-testid="audit-summary-page" className="mx-auto max-w-3xl">
      <PageHeader title="Audit summary" />
      {q.isLoading ? <SkeletonList rows={4} /> : q.isError ? <ErrorState message="Could not load audit summary" onRetry={() => void q.refetch()} /> : (
        <div>
          <p className="mb-2 text-lg font-bold">Session complete</p>
          <StatStrip items={[{ label: 'Items scanned', value: lines.length }, { label: 'Matching', value: ok.length, tone: 'text-success' }, { label: 'Discrepancies', value: bad.length, tone: bad.length ? 'text-error' : undefined }]} />
          {bad.length > 0 && <><SectionTitle>Discrepant</SectionTitle><ListCard>{bad.map((l, i) => <li key={i} className="flex min-h-14 items-center gap-2 px-4 py-2"><RowText wrap title={s(l.item_name) || s(l.item_id)} sub={`System ${s(l.system_qty)} → counted ${s(l.counted_qty)}`} /><b className="shrink-0 text-sm text-error">{s(l.difference_qty)}</b></li>)}</ListCard></>}
          {ok.length > 0 && <><SectionTitle>Matching</SectionTitle><ListCard>{ok.map((l, i) => <li key={i} className="flex min-h-12 items-center px-4 py-2 text-[15px]">{s(l.item_name) || s(l.item_id)}</li>)}</ListCard></>}
          <div className="mt-4 flex gap-2"><Button onClick={() => nav('/barcode/scan')}>Scan again</Button><Button variant="secondary" onClick={() => nav('/stock')}>Done</Button></div>
        </div>)}
    </div>
  )
}

/* ---------- missing labels ---------- */
export function MissingLabelsPage() {
  const bid = useBusinessId(); const nav = useNavigate(); const staff = useIsStaff(); const qc = useQueryClient()
  const [tab, setTab] = useState<'barcode' | 'code'>('barcode')
  const q = useQuery({ queryKey: ['stock', bid, 'missing-labels', tab], enabled: !!bid, queryFn: async ({ signal }) => {
    const r = await api<{ items?: Obj[] }>(bizPath(bid, '/stock/list'), { signal, query: { page: 1, per_page: 500, status: 'all', sort: 'name', ...(tab === 'barcode' ? { missing_barcode: 'true' } : { missing_item_code: 'true' }) } })
    return r.items ?? []
  } })
  const inform = async (id: string) => { try { await api(bizPath(bid, `/stock/${id}/notify-owner`), { method: 'POST', query: { alert: 'missing_barcode' }, body: {} }); toast.success('Owner informed') } catch (e) { toast.error(friendlyApiError(e)) } }
  const assign = async (it: Obj) => { const code = window.prompt('Barcode to assign') ?? ''; if (!code.trim()) return; try { await assignBarcode(bid, s(it.id), code); toast.success(`Barcode ${code.trim()} assigned`); void qc.invalidateQueries({ queryKey: ['stock', bid] }) } catch (e) { toast.error(friendlyApiError(e)) } }
  const rows = q.data ?? []
  return (
    <div data-testid="missing-labels-page" className="mx-auto max-w-4xl">
      <PageHeader title="Missing labels" actions={!staff && <HeaderAction variant="secondary" className="max-tablet:border-0 max-tablet:shadow-none" label="Bulk print labels" icon={<Printer className="size-5" />} onClick={() => nav('/barcode/bulk-print')} />} />
      <Segmented className="mb-3" label="Missing" value={tab} options={[['barcode', 'Missing barcode'], ['code', 'Missing item code']] as const} onChange={setTab} />
      {q.isLoading ? <SkeletonList rows={6} /> : q.isError ? <ErrorState message="Unable to load data" onRetry={() => void q.refetch()} />
        : rows.length === 0 ? <EmptyState title={tab === 'barcode' ? 'All items have packaging barcodes' : 'All items have internal codes'} message={tab === 'barcode' ? 'No packaging barcodes are missing right now.' : 'No internal item codes are missing right now.'} action={<Button onClick={() => nav(staff ? '/staff/stock' : '/stock')}>Open stock</Button>} />
        : <>
          <p className="mb-2 px-1 text-sm text-muted">{rows.length} {rows.length === 1 ? 'item' : 'items'}</p>
          {staff && <p className="mb-3 rounded-xl border border-border-strong bg-white text-text px-4 py-3 text-sm font-semibold">Ask owner/manager to assign barcodes and print labels.</p>}
          <ListCard>{rows.map((it) => { const id = s(it.id); return (
            <li key={id} data-testid="missing-label-row" className="flex min-h-16 items-center gap-1 py-1.5 pr-1 pl-4"><RowText wrap title={s(it.name)} sub={s(it.category_name)} />
              {staff ? <Button small variant="secondary" className="shrink-0 px-3.5" onClick={() => void inform(id)}>Inform owner</Button> : <>
                {tab === 'barcode' ? <Button small variant="secondary" className="shrink-0 px-3.5" aria-label={`Assign barcode to ${s(it.name)}`} onClick={() => void assign(it)}>Assign</Button> : <Button small variant="secondary" className="shrink-0 px-3.5" aria-label={`Edit item code of ${s(it.name)}`} onClick={() => nav(`/catalog/item/${id}/edit`)}>Add code</Button>}
                <button type="button" aria-label={`Print label for ${s(it.name)}`} title="Print label" className="grid size-11 shrink-0 place-items-center text-muted" onClick={() => nav(`/barcode/print/${id}`)}><Printer className="size-5" /></button></>}
            </li>) })}</ListCard></>}
    </div>
  )
}

/* ---------- create item from a scanned barcode ---------- */
export function QuickCreateFromScanPage() {
  const bid = useBusinessId(); const nav = useNavigate(); const qc = useQueryClient(); const [sp] = useSearchParams()
  const code = sp.get('code') ?? ''
  const [name, setName] = useState(''); const [itemCode, setItemCode] = useState(normalizeItemCode(code)); const [catId, setCatId] = useState(''); const [typeId, setTypeId] = useState(''); const [mode, setMode] = useState('loose_kg'); const [kg, setKg] = useState('')
  const [err, setErr] = useState<Record<string, string>>({})
  const cats = useQuery({ queryKey: ['catalog', bid, 'cats'], enabled: !!bid, queryFn: () => api<Obj[]>(bizPath(bid, '/item-categories')) })
  const types = useQuery({ queryKey: ['catalog', bid, 'types', catId], enabled: !!bid && !!catId, queryFn: () => api<Obj[]>(bizPath(bid, `/item-categories/${catId}/category-types`)) })
  const save = useMutation({
    mutationFn: () => { const unit = catalogUnitForMode(mode); return api<Obj>(bizPath(bid, '/catalog-items/from-scan'), { method: 'POST', body: { barcode: code.trim(), item_code: normalizeItemCode(itemCode), name: name.trim().toUpperCase(), type_id: typeId, default_unit: unit, ...(unit === 'bag' && Number(kg) > 0 ? { default_kg_per_bag: Number(kg) } : {}) } }) },
    onSuccess: (it) => { toast.success('Item created'); void qc.invalidateQueries({ queryKey: ['catalog', bid] }); nav(`/catalog/item/${s(it.id)}`, { replace: true }) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const submit = () => {
    const e: Record<string, string> = {}
    if (!isValidItemCode(normalizeItemCode(itemCode))) e.code = 'Enter a valid item code (A-Z, 0-9, -, _)'
    if (!name.trim()) e.name = 'Item name is required'
    if (!typeId) e.type = 'Pick a subcategory from search results'
    if (catalogUnitForMode(mode) === 'bag' && !(Number(kg) > 0) && !(parseKgFromName(name) ?? 0)) e.kg = 'Enter kg per bag'
    setErr(e); if (!Object.keys(e).length) save.mutate()
  }
  return (
    <div data-testid="quick-create-scan-page" className="mx-auto max-w-2xl">
      <PageHeader title="Create from barcode" />
      <div className="form-grid">
        <Input label="Barcode" value={code} readOnly />
        <Input label="Item name" value={name} error={err.name} onChange={(e) => setName(e.target.value)} />
        <Input label="Item code" value={itemCode} error={err.code} onChange={(e) => setItemCode(e.target.value)} />
        <Select label="Category" placeholder="Select" value={catId} onChange={(e) => { setCatId(e.target.value); setTypeId('') }} options={(cats.data ?? []).map((c) => ({ value: s(c.id), label: s(c.name) }))} />
        <Select label="Subcategory" placeholder="Select type" value={typeId} error={err.type} onChange={(e) => setTypeId(e.target.value)} options={(types.data ?? []).map((t) => ({ value: s(t.id), label: s(t.name) }))} />
        <Select label="Unit type" value={mode} onChange={(e) => setMode(e.target.value)} options={PACKAGING_MODES.map((m) => ({ value: m, label: MODE_LABEL[m] ?? m }))} />
        {catalogUnitForMode(mode) === 'bag' && <Input label="Kg per bag" value={kg} inputMode="decimal" error={err.kg} onChange={(e) => setKg(e.target.value.replace(/[^\d.]/g, ''))} />}
        <p className="text-body">Supplier and advanced settings can be added later.</p>
        <Button block loading={save.isPending} onClick={submit}>Save item</Button>
      </div>
    </div>
  )
}

/* ---------- public read-only item page (/item/:key, /scan/:token) ---------- */
export const ScanTokenRedirect = () => { const { token = '' } = useParams(); return <Navigate to={token ? `/item/${encodeURIComponent(token)}` : '/login'} replace /> }
export function PublicItemPage() {
  const { lookupKey = '' } = useParams()
  const nav = useNavigate()
  const signedIn = useSession((x) => x.status === 'signedIn')
  const scan = `/barcode/scan?code=${encodeURIComponent(lookupKey)}`
  const q = useQuery({ queryKey: ['public-item', lookupKey], retry: 1, queryFn: () => api<Obj>(`/public/items/${encodeURIComponent(lookupKey)}.json`) })
  if (signedIn) return <Navigate to={scan} replace /> // staff and owners get the card they can count on
  if (q.isLoading) return <div className="mx-auto max-w-md p-6"><SkeletonList rows={4} /></div>
  if (q.isError || !q.data) return <div className="mx-auto max-w-md p-6"><EmptyState title={q.error instanceof ApiError && q.error.status === 404 ? 'Item not found or link expired.' : 'Could not load item. Check your connection and try again.'} message="This link is read-only. Try scanning the QR on the label again." action={<Button onClick={() => void q.refetch()}>Retry</Button>} /></div>
  const d: Obj = { ...q.data, stock_status: q.data.status }
  const unit = s(d.stock_unit).toUpperCase()
  const when = shortRelative(d.last_stock_updated_at, new Date())
  const facts = [['Code', s(d.item_code) || s(d.barcode)], ['Rack', s(d.rack_location)], ['Category', s(d.category)], ['Updated', when ?? '']].filter(([, v]) => v)
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-4" data-testid="public-item-page">
      <p className="flex items-center gap-2 text-sm font-semibold text-body"><img src="/brand/logo.webp" alt="" className="size-9 rounded-full object-cover" />New Harisree Agency</p>
      <section className="rounded-2xl border border-border bg-card p-5">
        <h1 className="text-xl leading-tight font-extrabold break-words">{s(d.name) || 'Item'}</h1>
        <p className="mt-4 text-sm font-semibold text-muted">In stock</p>
        <p className="text-5xl leading-tight font-black" data-testid="public-in-hand">{formatStockQtyForUnit(unit, num(d.in_hand))} <span className="text-xl font-bold text-muted">{unit}</span></p>
        <p className={`font-bold ${TONE_TEXT[statusTone(d)]}`}>{statusLabel(d)}</p>
        <dl className="mt-4 divide-y divide-border border-t border-border">
          {facts.map(([k, v]) => <div key={k} className="flex min-h-11 items-center justify-between gap-4"><dt className="text-muted">{k}</dt><dd className="min-w-0 text-right font-semibold break-words">{v}</dd></div>)}
        </dl>
      </section>
      <Button block variant="secondary" onClick={() => { saveIntendedProtectedRoute(scan); nav('/login') }}>Staff sign in to count</Button>
    </main>
  )
}
