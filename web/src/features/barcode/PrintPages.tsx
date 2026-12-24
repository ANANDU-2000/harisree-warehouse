/** Ports of barcode_print_page.dart (single label) and bulk_barcode_print_page.dart (multi-select, A4 sheet or roll). */
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { downloadBlob } from '@/features/purchase/pdf/purchasePdf'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, EmptyState, ErrorState, Input, ListCard, PageHeader, RowText, SearchField, Segmented, Select, SkeletonList, StickyActions, toast } from '@/ui'
import { barcodeLabel, barcodeLabelBatch, type Obj } from './barcodeApi'
import { buildRollPdf, buildSheetPdf, expandCopies, labelFileName, qrText, symbolImage, type LabelData, type LabelSize, type SymbolMode } from './labelPdf'

const s = (v: unknown) => (v == null ? '' : String(v))
const SIZES: [LabelSize, string][] = [['small', 'Small 30×10 mm'], ['medium', 'Medium 50×25 mm'], ['large', 'Large 100×50 mm']]
const MODES: [SymbolMode, string][] = [['both', 'QR and barcode'], ['qr', 'QR only'], ['code128', 'Barcode only']]
/** The server's APP_URL setting wins. Without it, the https address staff are using now; never localhost or a plain LAN address. */
export function labelLink(l: Obj, at: { protocol: string; hostname: string; origin: string } = window.location): string | undefined {
  if (s(l.public_url)) return s(l.public_url)
  const usable = at.protocol === 'https:' && !/^(localhost|[\d.]+|\[.*\])$/.test(at.hostname)
  return s(l.public_token) && usable ? `${at.origin}/item/${s(l.public_token)}` : undefined
}
export const labelFrom = (l: Obj): LabelData => ({ link: labelLink(l), code: s(l.barcode) || s(l.item_code), name: s(l.item_name ?? l.name), itemCode: s(l.item_code) || undefined, unit: s(l.unit), category: s(l.category_name) })

/** What a stranger's phone will do with the printed QR. */
function LinkNote({ mode, size, link }: { mode: SymbolMode; size: LabelSize; link?: string }) {
  if (mode === 'code128') return null
  const text = size === 'small' ? 'Small labels only hold the item code. For a QR that opens on any phone, use Medium or Large.'
    : link ? `Any phone camera opens ${new URL(link).host}. Print a few and test them first: if this address changes, printed QR codes stop opening.`
    : 'This QR works in the app only. To let any phone open it, open the app through its https address and print from there.'
  return <p className="text-sm text-body" data-testid="label-link-note">{text}</p>
}

function Options({ size, setSize, mode, setMode, copies, setCopies }: { size: LabelSize; setSize: (v: LabelSize) => void; mode: SymbolMode; setMode: (v: SymbolMode) => void; copies: string; setCopies: (v: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 tablet:grid-cols-3 [&>:first-child]:max-tablet:col-span-2">
      <Select label="Label size" value={size} onChange={(e) => setSize(e.target.value as LabelSize)} options={SIZES.map(([v, l]) => ({ value: v, label: l }))} />
      <Select label="Symbol" value={mode} onChange={(e) => setMode(e.target.value as SymbolMode)} options={MODES.map(([v, l]) => ({ value: v, label: l }))} />
      <Input label="Copies" value={copies} inputMode="numeric" onChange={(e) => setCopies(e.target.value.replace(/\D/g, ''))} />
    </div>
  )
}

export function BarcodePrintPage() {
  const { itemId = '' } = useParams()
  const bid = useBusinessId(); const nav = useNavigate()
  const [size, setSize] = useState<LabelSize>('medium'); const [mode, setMode] = useState<SymbolMode>('both'); const [copies, setCopies] = useState('1')
  const q = useQuery({ queryKey: ['stock', bid, 'label', itemId], enabled: !!bid && !!itemId, queryFn: () => barcodeLabel(bid, itemId) })
  const label = q.data ? labelFrom(q.data) : null
  const [preview, setPreview] = useState<string[]>([])
  const code = label?.code ?? ''; const qr = label ? qrText(label, size) : ''
  useEffect(() => {
    if (!code) return setPreview([])
    try { setPreview([...(mode !== 'code128' ? [symbolImage(qr, 'qrcode')] : []), ...(mode !== 'qr' ? [symbolImage(code, 'code128')] : [])]) } catch { setPreview([]) }
  }, [code, qr, mode])
  const download = () => {
    if (!label?.code) return
    try { downloadBlob(buildRollPdf(expandCopies([label], Number(copies) || 1), size, mode), labelFileName(label.name)) } catch (e) { toast.error(friendlyApiError(e)) }
  }
  if (!itemId) return <EmptyState title="No item selected for label print." message="Open an item and choose Print label." action={<Button onClick={() => nav('/stock')}>Open stock</Button>} />
  return (
    <div data-testid="print-page" className="mx-auto max-w-2xl">
      <PageHeader title="Print label" />
      {q.isLoading ? <SkeletonList rows={3} /> : q.isError ? <ErrorState message="Could not load label data" onRetry={() => void q.refetch()} />
        : !label ? <EmptyState title="No label data" message="" />
        : !label.code ? <EmptyState title="Add an item code or barcode so this label can print." message={label.name} action={<Button onClick={() => nav(`/catalog/item/${itemId}/edit`)}>Edit item code</Button>} />
        : <div className="space-y-3">
          <section className="space-y-2 rounded-2xl border border-border bg-surface2 p-6 text-center" data-testid="label-preview"><p className="text-xs font-bold tracking-wide text-muted">LABEL PREVIEW</p><div className="mx-auto max-w-xs space-y-1 rounded-lg bg-card p-4 shadow-sm"><p className="font-extrabold">{label.name}</p><div className="flex items-center justify-center gap-3">{preview.map((src, i) => <img key={i} src={src} alt={mode === 'qr' || (mode === 'both' && i === 0) ? 'QR code' : 'Barcode'} className="max-h-24 min-w-0 shrink" />)}</div><p className="text-body">{label.code}</p></div></section>
          <Options size={size} setSize={setSize} mode={mode} setMode={setMode} copies={copies} setCopies={setCopies} />
          <LinkNote mode={mode} size={size} link={label.link} />
          <Button block onClick={download}>Download label PDF</Button>
        </div>}
    </div>
  )
}

export function BulkPrintPage() {
  const bid = useBusinessId()
  const [text, setText] = useState(''); const [q, setQ] = useState('')
  const [sel, setSel] = useState<Record<string, string>>({})
  const [size, setSize] = useState<LabelSize>('medium'); const [mode, setMode] = useState<SymbolMode>('both'); const [copies, setCopies] = useState('1'); const [layout, setLayout] = useState<'sheet' | 'roll'>('sheet')
  const [busy, setBusy] = useState(false)
  useEffect(() => { const t = setTimeout(() => setQ(text), 250); return () => clearTimeout(t) }, [text])
  const list = useQuery({ queryKey: ['stock', bid, 'bulk-print', q], enabled: !!bid, queryFn: ({ signal }) => api<{ items?: Obj[] }>(bizPath(bid, '/stock/list'), { signal, query: { page: 1, per_page: 200, status: 'all', sort: 'name', ...(q.trim() ? { q: q.trim() } : {}) } }) })
  const rows = list.data?.items ?? []
  const ids = Object.keys(sel)
  const first = useQuery({ queryKey: ['stock', bid, 'label', s(rows[0]?.id)], enabled: !!bid && !!rows[0], queryFn: () => barcodeLabel(bid, s(rows[0]!.id)) }) // which address the QR will hold
  const toggle = (id: string, name: string) => setSel((p) => { const n = { ...p }; if (id in n) delete n[id]; else n[id] = name; return n })
  const selectAll = () => setSel((p) => { const n = { ...p }; for (const r of rows) n[s(r.id)] = s(r.name); return n })
  const generate = async () => {
    if (!ids.length) { toast.error('Select at least one item'); return }
    setBusy(true)
    try {
      const labels = (await barcodeLabelBatch(bid, ids)).map(labelFrom).filter((l) => l.code)
      if (!labels.length) { toast.error('No selected item has a barcode or item code'); return }
      const all = expandCopies(labels, Number(copies) || 1)
      downloadBlob(layout === 'sheet' ? buildSheetPdf(all, size, mode) : buildRollPdf(all, size, mode), labelFileName('bulk'))
      toast.success(`${all.length} label(s) ready`)
    } catch (e) { toast.error(friendlyApiError(e)) } finally { setBusy(false) }
  }
  const count = useMemo(() => ids.length, [ids])
  return (
    <div data-testid="bulk-print-page" className="mx-auto max-w-4xl">
      <PageHeader title="Bulk print labels" />
      <section className="mb-3 space-y-3 rounded-2xl border border-border bg-card p-4">
        <Segmented label="Paper" value={layout} options={[['sheet', 'A4 sheet'], ['roll', 'Roll']] as const} onChange={setLayout} />
        <Options size={size} setSize={setSize} mode={mode} setMode={setMode} copies={copies} setCopies={setCopies} />
        <LinkNote mode={mode} size={size} link={first.data && labelLink(first.data)} />
      </section>
      <SearchField label="Search items" value={text} onChange={setText} />
      <div className="flex min-h-12 items-center gap-1 pl-1"><span className="flex-1 text-sm font-semibold text-body" data-testid="bulk-count">{count} selected</span>{count > 0 && <Button small variant="ghost" className="px-3" onClick={() => setSel({})}>Clear</Button>}<Button small variant="ghost" className="px-3" onClick={selectAll}>Select all shown</Button></div>
      {list.isLoading ? <SkeletonList rows={6} /> : list.isError ? <ErrorState message="Could not load items" onRetry={() => void list.refetch()} />
        : rows.length === 0 ? <EmptyState title="No matches" message="Try another word, or clear search." />
        : <ListCard className="mb-3">{rows.map((r) => { const id = s(r.id); return (
          <li key={id}><label className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2 hover:bg-surface2"><input type="checkbox" className="size-5 shrink-0" checked={id in sel} onChange={() => toggle(id, s(r.name))} aria-label={`Select ${s(r.name)}`} /><RowText wrap title={s(r.name)} sub={s(r.barcode) || s(r.item_code) || 'No code'} /></label></li>) })}</ListCard>}
      <StickyActions><Button block loading={busy} onClick={() => void generate()}>{count ? `Generate PDF (${count})` : 'Generate PDF'}</Button></StickyActions>
    </div>
  )
}
