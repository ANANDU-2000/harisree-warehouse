/** /purchase/scan-draft: bill photo -> AI draft lines -> user matches to catalog and edits -> opens the purchase wizard.
 *  AI never saves a purchase: the wizard review step and its Save button are still the user's. */
import { useMutation, useQuery } from '@tanstack/react-query'
import { Camera, ImagePlus, Trash2 } from '@/ui/icons'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, ErrorState, Input, PageHeader, Select, toast } from '@/ui'
import { bestMatch, saveScanHandoff } from './scanDraft'
import { listCatalogItems } from './wizardApi'

interface OcrOut {
  items: { item_name: string; qty: number; unit: string; landing_cost: number }[]
  supplier_name: string | null
  bill_no: string | null
  confidence: number
  note: string
}
interface Row { key: number; name: string; catalogId: string; qty: string; unit: string; rate: string }

/** Downscale to <=1600px JPEG: phone photos are 5-10 MB and the API caps images at 8 MB. */
async function toJpegBase64(file: File): Promise<string> {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k)
  c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85))
  if (!blob) throw new Error('image')
  const buf = new Uint8Array(await blob.arrayBuffer())
  let bin = ''
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return btoa(bin)
}

export default function ScanDraftPage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const cam = useRef<HTMLInputElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [meta, setMeta] = useState<{ supplier: string | null; bill: string | null; note: string }>({ supplier: null, bill: null, note: '' })
  const catalog = useQuery({ queryKey: ['wizard', bid, 'catalog'], queryFn: () => listCatalogItems(bid), enabled: !!bid })
  const cat = (catalog.data ?? []).map((r) => ({ id: String(r.id), name: String(r.name ?? '') }))

  const read = useMutation({
    mutationFn: async (file: File) => {
      const image_base64 = await toJpegBase64(file)
      return api<OcrOut>(bizPath(bid, '/media/ocr'), { method: 'POST', body: { image_base64, use_ai: true }, timeoutMs: 120_000 })
    },
    onSuccess: (out) => {
      setMeta({ supplier: out.supplier_name, bill: out.bill_no, note: out.note })
      setRows(out.items.map((l, i) => ({
        key: i, name: l.item_name, catalogId: bestMatch(l.item_name, cat)?.id ?? '',
        qty: String(l.qty), unit: l.unit, rate: l.landing_cost ? String(l.landing_cost) : '',
      })))
    },
    onError: (e) => toast.error(friendlyApiError(e)),
  })

  const onFile = (f: File | undefined) => {
    if (!f) return
    setRows(null)
    setPreview(URL.createObjectURL(f))
    read.mutate(f)
  }
  const patch = (key: number, p: Partial<Row>) => setRows((r) => r && r.map((x) => (x.key === key ? { ...x, ...p } : x)))
  const usable = (rows ?? []).filter((r) => r.catalogId && Number(r.qty) > 0)
  const skipped = (rows?.length ?? 0) - usable.length

  const next = () => {
    saveScanHandoff({
      supplierName: meta.supplier, billNo: meta.bill,
      lines: usable.map((r) => ({ catalogItemId: r.catalogId, qty: Number(r.qty), unit: r.unit, rate: Number(r.rate) || 0 })),
    })
    nav('/purchase/new?scan=1&items=' + [...new Set(usable.map((r) => r.catalogId))].join(','))
  }

  return (
    <div data-testid="scan-draft-page" className="mx-auto max-w-3xl pb-28">
      <PageHeader title="Scan a bill" />
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onFile(e.target.files?.[0])} data-testid="scan-camera" />
      <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => onFile(e.target.files?.[0])} data-testid="scan-file" />
      <section className="rounded-2xl border-2 border-dashed border-border bg-card p-4 text-center">
        {!preview && <><span className="mx-auto mt-3 grid size-16 place-items-center rounded-full bg-primary-soft text-primary"><Camera className="size-8" /></span>
          <p className="mt-3 text-lg font-bold text-text">Take a photo of the bill</p>
          <p className="mx-auto mt-1 mb-4 max-w-sm text-sm text-muted">We read the items, you check them, then the purchase form opens filled in. Nothing is saved until you save the purchase.</p></>}
        <div className="grid grid-cols-2 gap-2">
          <Button className="px-2 text-[15px] whitespace-nowrap" onClick={() => cam.current?.click()} icon={<Camera className="size-5" />} block loading={read.isPending}>Take photo</Button>
          <Button className="px-2 text-[15px] whitespace-nowrap" variant="secondary" onClick={() => pick.current?.click()} icon={<ImagePlus className="size-5" />} block disabled={read.isPending}>Choose photo</Button>
        </div>
      </section>
      {!preview && <ul className="mt-4 list-disc space-y-1 pl-6 text-sm text-body"><li>Lay the bill flat in good light</li><li>Fit all four corners in the photo</li><li>One bill per photo</li></ul>}
      {preview && <img src={preview} alt="Bill" className="mt-4 max-h-56 w-full rounded-lg border border-border object-contain" />}
      {read.isPending && <p className="pt-4 text-base text-muted" data-testid="scan-reading">Reading the bill…</p>}
      {catalog.isError && <ErrorState message={friendlyApiError(catalog.error)} onRetry={() => void catalog.refetch()} />}

      {rows && (
        <div className="space-y-3 pt-4" data-testid="scan-lines">
          <p className="text-sm text-muted">{meta.note}</p>
          {(meta.supplier || meta.bill) && <p className="text-base text-text">{[meta.supplier, meta.bill && `Bill ${meta.bill}`].filter(Boolean).join(' · ')}</p>}
          {rows.length === 0 && <p className="text-base text-text">No lines found. Retake the photo closer, flat and well lit.</p>}
          {rows.map((r) => (
            <Card key={r.key} className="space-y-3 p-4">
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 text-base font-semibold text-text">{r.name}</p>
                <button type="button" aria-label={`Remove ${r.name}`} onClick={() => setRows((x) => x && x.filter((y) => y.key !== r.key))} className="grid size-12 shrink-0 place-items-center rounded-full hover:bg-surface2"><Trash2 className="size-5 text-muted" /></button>
              </div>
              <Select label="Catalog item" value={r.catalogId} onChange={(e) => patch(r.key, { catalogId: e.target.value })} placeholder="Not matched: pick an item"
                options={cat.map((c) => ({ value: c.id, label: c.name }))} error={r.catalogId ? undefined : 'Pick the catalog item, or this line is skipped'} />
              <div className="grid grid-cols-2 gap-3">
                <Input label={`Qty (${r.unit})`} inputMode="decimal" value={r.qty} onChange={(e) => patch(r.key, { qty: e.target.value })} />
                <Input label="Rate ₹" inputMode="decimal" value={r.rate} onChange={(e) => patch(r.key, { rate: e.target.value })} />
              </div>
            </Card>
          ))}
        </div>
      )}

      {rows && rows.length > 0 && (
        <div className="fixed inset-x-0 bottom-[var(--nav-h,0px)] z-10 border-t border-border bg-card px-4 py-3 md:static md:border-0 md:bg-transparent md:px-0">
          <Button block disabled={usable.length === 0} onClick={next}>
            {usable.length ? `Continue with ${usable.length} item${usable.length === 1 ? '' : 's'}` : 'Match at least one item'}
          </Button>
          {skipped > 0 && usable.length > 0 && <p className="pt-1 text-center text-sm text-muted">{skipped} unmatched line{skipped === 1 ? '' : 's'} will be skipped</p>}
        </div>
      )}
    </div>
  )
}
