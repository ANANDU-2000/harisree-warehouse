/** Ports of barcode_print_page.dart (single label) and bulk_barcode_print_page.dart (multi-select, A4 sheet or roll). */
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { downloadBlob } from '@/features/purchase/pdf/purchasePdf'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, Chip, EmptyState, ErrorState, Input, PageHeader, Select, SkeletonList, toast } from '@/ui'
import { barcodeLabel, barcodeLabelBatch, type Obj } from './barcodeApi'
import { buildRollPdf, buildSheetPdf, expandCopies, labelFileName, symbolImage, type LabelData, type LabelSize, type SymbolMode } from './labelPdf'

const s = (v: unknown) => (v == null ? '' : String(v))
const SIZES: [LabelSize, string][] = [['small', 'Small 30×10 mm'], ['medium', 'Medium 50×25 mm'], ['large', 'Large 100×50 mm']]
const MODES: [SymbolMode, string][] = [['code128', 'Code 128'], ['qr', 'QR code'], ['both', 'Code 128 + QR']]
export const labelFrom = (l: Obj): LabelData => ({ code: s(l.barcode) || s(l.item_code), name: s(l.item_name ?? l.name), itemCode: s(l.item_code) || undefined, unit: s(l.unit), category: s(l.category_name) })

function Options({ size, setSize, mode, setMode, copies, setCopies }: { size: LabelSize; setSize: (v: LabelSize) => void; mode: SymbolMode; setMode: (v: SymbolMode) => void; copies: string; setCopies: (v: string) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Select label="Label size" value={size} onChange={(e) => setSize(e.target.value as LabelSize)} options={SIZES.map(([v, l]) => ({ value: v, label: l }))} />
      <Select label="Symbol" value={mode} onChange={(e) => setMode(e.target.value as SymbolMode)} options={MODES.map(([v, l]) => ({ value: v, label: l }))} />
      <Input label="Copies" value={copies} inputMode="numeric" onChange={(e) => setCopies(e.target.value.replace(/\D/g, ''))} />
    </div>
  )
}

export function BarcodePrintPage() {
  const { itemId = '' } = useParams()
  const bid = useBusinessId(); const nav = useNavigate()
  const [size, setSize] = useState<LabelSize>('medium'); const [mode, setMode] = useState<SymbolMode>('code128'); const [copies, setCopies] = useState('1')
  const q = useQuery({ queryKey: ['stock', bid, 'label', itemId], enabled: !!bid && !!itemId, queryFn: () => barcodeLabel(bid, itemId) })
  const label = q.data ? labelFrom(q.data) : null
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    if (!label?.code) return setPreview(null)
    try { setPreview(symbolPreview(label.code, mode)) } catch { setPreview(null) }
  }, [label?.code, mode])
  const download = () => {
    if (!label?.code) return
    try { downloadBlob(buildRollPdf(expandCopies([label], Number(copies) || 1), size, mode), labelFileName(label.name)) } catch (e) { toast.error(friendlyApiError(e)) }
  }
  if (!itemId) return <EmptyState title="No item selected for label print." message="Open an item and choose Print label." action={<Button onClick={() => nav('/stock')}>Open stock</Button>} />
  return (
    <div data-testid="print-page" className="pb-28">
      <PageHeader title="Print label" />
      {q.isLoading ? <SkeletonList rows={3} /> : q.isError ? <ErrorState message="Could not load label data" onRetry={() => void q.refetch()} />
        : !label ? <EmptyState title="No label data" message="" />
        : !label.code ? <EmptyState title="Add an item code or barcode so this label can print." message={label.name} action={<Button onClick={() => nav(`/catalog/item/${itemId}/edit`)}>Edit item code</Button>} />
        : <div className="space-y-3">
          <Card className="space-y-1 p-4 text-center" data-testid="label-preview"><p className="text-xs font-bold text-muted">LABEL PREVIEW</p><p className="font-extrabold">{label.name}</p>{preview && <img src={preview} alt="Barcode" className="mx-auto max-h-24" />}<p className="text-body">{label.code}</p></Card>
          <Options size={size} setSize={setSize} mode={mode} setMode={setMode} copies={copies} setCopies={setCopies} />
          <Button block onClick={download}>Download label PDF</Button>
        </div>}
    </div>
  )
}
const symbolPreview = (code: string, mode: SymbolMode) => symbolImage(code, mode === 'qr' ? 'qrcode' : 'code128')

export function BulkPrintPage() {
  const bid = useBusinessId()
  const [text, setText] = useState(''); const [q, setQ] = useState('')
  const [sel, setSel] = useState<Record<string, string>>({})
  const [size, setSize] = useState<LabelSize>('medium'); const [mode, setMode] = useState<SymbolMode>('code128'); const [copies, setCopies] = useState('1'); const [layout, setLayout] = useState<'sheet' | 'roll'>('sheet')
  const [busy, setBusy] = useState(false)
  useEffect(() => { const t = setTimeout(() => setQ(text), 250); return () => clearTimeout(t) }, [text])
  const list = useQuery({ queryKey: ['stock', bid, 'bulk-print', q], enabled: !!bid, queryFn: ({ signal }) => api<{ items?: Obj[] }>(bizPath(bid, '/stock/list'), { signal, query: { page: 1, per_page: 200, status: 'all', sort: 'name', ...(q.trim() ? { q: q.trim() } : {}) } }) })
  const rows = list.data?.items ?? []
  const ids = Object.keys(sel)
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
    <div data-testid="bulk-print-page" className="pb-28">
      <PageHeader title="Bulk print labels" />
      <Input label="Search items" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="my-2 flex flex-wrap items-center gap-2"><Chip selected={layout === 'sheet'} onClick={() => setLayout('sheet')}>A4 sheet</Chip><Chip selected={layout === 'roll'} onClick={() => setLayout('roll')}>Roll</Chip><Button small variant="ghost" onClick={selectAll}>Select all shown</Button><Button small variant="ghost" onClick={() => setSel({})}>Clear</Button><span className="font-bold" data-testid="bulk-count">{count} selected</span></div>
      <Options size={size} setSize={setSize} mode={mode} setMode={setMode} copies={copies} setCopies={setCopies} />
      {list.isLoading ? <SkeletonList rows={6} /> : list.isError ? <ErrorState message="Could not load items" onRetry={() => void list.refetch()} />
        : <ul className="my-3 space-y-1">{rows.map((r) => { const id = s(r.id); return (
          <li key={id}><label className="flex min-h-12 items-center gap-3 rounded-lg border border-border bg-card p-2"><input type="checkbox" className="size-5" checked={id in sel} onChange={() => toggle(id, s(r.name))} aria-label={`Select ${s(r.name)}`} /><span className="flex-1"><span className="block font-bold">{s(r.name)}</span><span className="text-body">{s(r.barcode) || s(r.item_code) || 'No code'}</span></span></label></li>) })}</ul>}
      <Button block loading={busy} onClick={() => void generate()}>Generate PDF</Button>
    </div>
  )
}
