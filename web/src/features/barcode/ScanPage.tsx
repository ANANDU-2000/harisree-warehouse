/** Port of barcode_scan_page.dart (+ result panel, scan session): camera, USB/BT wedge, manual lookup. */
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, ScanLine } from '@/ui/icons'
import { useNavigate, useSearchParams } from 'react-router'
import { useBusinessId, useIsStaff, usePermission } from '@/auth/session'
import { api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { feedback } from '@/lib/feedback'
import { Illustration } from '@/ui/Illustrations'
import { formatStockQtyForUnit } from '@/features/stock/stockList'
import { Button, Card, Chip, EmptyState, Input, ListCard, PageHeader, RowText, SearchField, SectionTitle, Sheet, toast, formatMoney } from '@/ui'
import { purchaseLink } from '@/features/purchase/links'
import { assignBarcode, isNotFound, loadRecentScans, lookupBarcode, pushRecentScan, type Obj, type RecentScan } from './barcodeApi'

type Phase = { kind: 'idle' } | { kind: 'looking'; code: string } | { kind: 'found'; code: string; item: Obj } | { kind: 'notfound'; code: string } | { kind: 'error'; code: string; message: string }
const s = (v: unknown) => (v == null ? '' : String(v))

const FORMATS = ['code_128', 'ean_13', 'ean_8', 'qr_code', 'upc_a', 'upc_e', 'code_39', 'itf']
type Detector = { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> }

function useCamera(onCode: (c: string) => void) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [on, setOn] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [torch, setTorch] = useState<boolean | null>(null) // null = not supported
  const trackRef = useRef<MediaStreamTrack | null>(null)
  const cb = useRef(onCode); cb.current = onCode
  useEffect(() => {
    if (!on) return
    const stopFns: (() => void)[] = []
    let stop = false; let stream: MediaStream | null = null; let timer = 0; let last = { code: '', at: 0 }
    const emit = (code: string) => { const t = Date.now(); if (code === last.code && t - last.at < 1500) return; last = { code, at: t }; feedback('scan'); cb.current(code) }
    ;(async () => {
      try {
        if (!window.isSecureContext) throw Object.assign(new Error('insecure'), { name: 'InsecureContext' })
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
        if (stop || !videoRef.current) return
        const track = stream.getVideoTracks()[0] ?? null; trackRef.current = track
        try { // continuous autofocus where supported; torch capability
          const caps = (track?.getCapabilities?.() ?? {}) as { focusMode?: string[]; torch?: boolean }
          if (caps.focusMode?.includes('continuous')) await track!.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] })
          setTorch(caps.torch ? false : null)
        } catch { /* optional */ }
        videoRef.current.srcObject = stream; await videoRef.current.play()
        const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector
        if (BD) {
          const det = new BD({ formats: FORMATS })
          const loop = async () => {
            if (stop) return
            try { if (videoRef.current && videoRef.current.readyState >= 2) { const r = await det.detect(videoRef.current); if (r[0]?.rawValue) emit(r[0].rawValue) } } catch { /* frame not ready */ }
            timer = window.setTimeout(() => { void loop() }, 100)
          }
          void loop()
        } else {
          // Desktop Chrome/Firefox: zxing, limited to retail formats and polled every 80ms (default 500ms).
          const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')])
          const hints = new Map<unknown, unknown>([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.QR_CODE, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_39, BarcodeFormat.ITF]]])
          const reader = new BrowserMultiFormatReader(hints as Map<import('@zxing/library').DecodeHintType, unknown>, { delayBetweenScanAttempts: 80, delayBetweenScanSuccess: 600 })
          const ctl = await reader.decodeFromVideoElement(videoRef.current, (res) => { if (res) emit(res.getText()) })
          if (stop) ctl.stop()
          stopFns.push(() => ctl.stop())
        }
      } catch (e) {
        const name = e instanceof Error ? e.name : ''
        setErr(name === 'NotAllowedError' ? 'Camera permission denied. Allow the camera in the browser, or use manual entry.'
          : name === 'InsecureContext' ? 'The camera needs a secure (https) address. Open the app through its https link, or use manual entry.'
          : 'Camera not available. Use manual entry.')
        setOn(false)
      }
    })()
    return () => { stop = true; window.clearTimeout(timer); stopFns.forEach((fn) => fn()); stream?.getTracks().forEach((tr) => tr.stop()); trackRef.current = null; setTorch(null) }
  }, [on])
  const toggleTorch = async () => {
    const tr = trackRef.current; if (!tr || torch == null) return
    try { await tr.applyConstraints({ advanced: [{ torch: !torch } as MediaTrackConstraintSet] }); setTorch(!torch) } catch { setErr('Torch is not available on this camera.') }
  }
  return { videoRef, on, setOn, err, torch, toggleTorch }
}

function AssignSheet({ code, onClose, onAssigned }: { code: string; onClose: () => void; onAssigned: (id: string) => void }) {
  const bid = useBusinessId()
  const [q, setQ] = useState('')
  const list = useQuery({ queryKey: ['stock', bid, 'assign-pick', q], enabled: !!bid, queryFn: ({ signal }) => api<{ items?: Obj[] }>(bizPath(bid, '/stock/list'), { signal, query: { page: 1, per_page: 30, status: 'all', sort: 'name', ...(q.trim() ? { q: q.trim() } : {}) } }) })
  const pick = async (it: Obj) => { try { await assignBarcode(bid, s(it.id), code); toast.success(`Barcode ${code} assigned`); onAssigned(s(it.id)) } catch (e) { toast.error(friendlyApiError(e)) } }
  return (
    <Sheet open onClose={onClose} title={`Assign barcode ${code}`}>
      <SearchField label="Search items" value={q} onChange={setQ} />
      <ul className="mt-2 max-h-80 divide-y divide-border overflow-auto">{(list.data?.items ?? []).map((it) => (
        <li key={s(it.id)}><button className="flex min-h-14 w-full items-center px-1 py-2 text-left hover:bg-surface2" onClick={() => void pick(it)} data-testid="assign-option"><RowText title={s(it.name)} sub={s(it.item_code)} /></button></li>))}</ul>
    </Sheet>
  )
}

export default function ScanPage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const staff = useIsStaff()
  const canPrint = usePermission('barcode_print') || !staff
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [manual, setManual] = useState('')
  const [recent, setRecent] = useState<RecentScan[]>(() => loadRecentScans(8))
  const [assign, setAssign] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const cache = useRef(new Map<string, Obj>())
  const [sp] = useSearchParams()
  const inputRef = useRef<HTMLInputElement>(null)
  const run = useCallback(async (raw: string) => {
    const code = raw.trim()
    if (!code) return
    abort.current?.abort() // a newer scan wins; never wait on a stale lookup
    const ctl = new AbortController(); abort.current = ctl
    const cached = cache.current.get(code)
    setPhase(cached ? { kind: 'found', code, item: cached } : { kind: 'looking', code }) // cached result shows instantly, then refreshes
    try {
      const item = await lookupBarcode(bid, code, ctl.signal)
      if (ctl.signal.aborted) return
      cache.current.set(code, item)
      pushRecentScan({ id: s(item.id), name: s(item.name), code }); setRecent(loadRecentScans(8))
      setPhase({ kind: 'found', code, item })
    } catch (e) {
      if (ctl.signal.aborted) return
      if (isNotFound(e)) { cache.current.delete(code); feedback('error'); setPhase({ kind: 'notfound', code }) } else { feedback('error'); setPhase({ kind: 'error', code, message: friendlyApiError(e) }) }
    }
  }, [bid])
  const cam = useCamera((c) => void run(c))
  useEffect(() => { const c = sp.get('code'); if (c) void run(c) }, [sp, run])
  const next = () => { setPhase({ kind: 'idle' }); setManual(''); inputRef.current?.focus() }
  const it = phase.kind === 'found' ? phase.item : null
  const unit = s(it?.unit)
  return (
    <div data-testid="scan-page" className="mx-auto max-w-3xl">
      <PageHeader title="Scan barcode" />
      <section className="mb-3 overflow-hidden rounded-2xl border border-border bg-card">
        {cam.on ? (
          <div className="relative">
            <video ref={cam.videoRef} className="aspect-video max-h-80 w-full bg-black object-cover" muted playsInline data-testid="scan-video" />
            <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
              <div className="h-1/2 w-3/5 rounded-2xl border-2 border-white/80 shadow-sm" />
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => cam.setOn(true)} className="flex aspect-video max-h-80 w-full flex-col items-center justify-center gap-2 bg-surface2 text-body">
            <span className="grid size-16 place-items-center rounded-full bg-primary text-white"><ScanLine className="size-8" /></span><span className="font-bold text-text">Start camera</span><span className="text-sm">or type the code below</span>
          </button>
        )}
        {cam.on && <div className="flex gap-2 p-2"><Button className="flex-1" variant="secondary" onClick={() => cam.setOn(false)}>Stop camera</Button>{cam.torch != null && <Button className="flex-1" variant={cam.torch ? 'primary' : 'secondary'} onClick={() => void cam.toggleTorch()}>Torch {cam.torch ? 'on' : 'off'}</Button>}</div>}
        {cam.err && <p role="alert" className="px-4 py-2.5 text-sm font-semibold text-error">{cam.err}</p>}
      </section>
      <form className="mb-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(manual) }}>
        <div className="flex-1"><Input ref={inputRef} label="Barcode or item code" placeholder="Type or paste a code" value={manual} onChange={(e) => setManual(e.target.value)} autoFocus autoComplete="off" /></div>
        <Button type="submit" loading={phase.kind === 'looking'}>Look up</Button>
      </form>
      {phase.kind === 'idle' && recent.length > 0 && <>
        <SectionTitle action={!staff && <Button small variant="ghost" className="px-2" onClick={() => nav('/barcode/scan-history')}>History</Button>}>Recent scans</SectionTitle>
        <div className="mb-3 chip-row" data-testid="scan-recent">{recent.map((r) => <Chip key={r.code} onClick={() => void run(r.code)}>{r.name || r.code}</Chip>)}</div></>}
      {phase.kind === 'error' && <Card className="space-y-2 p-3.5" data-testid="scan-error"><p className="font-extrabold">Lookup failed</p><p className="text-body">{phase.message}</p><Button onClick={() => void run(phase.code)}>Retry</Button></Card>}
      {phase.kind === 'notfound' && (
        <Card className="space-y-2 p-3.5" data-testid="scan-notfound"><Illustration kind="scan" size={64} /><p className="font-extrabold">No item for {phase.code}</p><p className="text-body">Create an item with this barcode or assign it to an existing one.</p>
          <div className="flex flex-wrap gap-2">{!staff || canPrint ? <Button onClick={() => nav(`/catalog/quick-add-from-scan?code=${encodeURIComponent(phase.code)}`)}>Create new item</Button> : null}<Button variant="secondary" onClick={() => setAssign(phase.code)}>Assign to existing item</Button><Button variant="ghost" onClick={next}>Continue scanning</Button></div></Card>)}
      {it && (
        <Card className="page-in space-y-2 p-3.5" data-testid="scan-result">
          <p className="text-xl font-extrabold">{s(it.name)}</p>
          <p className="text-body">Code {s(it.item_code) || (phase.kind === 'found' ? phase.code : '')}</p>
          <p className="font-bold">Stock {formatStockQtyForUnit(unit, Number(it.current_stock) || 0)} {unit.toUpperCase()}</p>
          {it.last_purchase_date != null && <p className="text-body">Last purchase {s(it.last_purchase_qty)} {s(it.last_purchase_unit)}{Number(it.last_purchase_rate) > 0 ? ` @ ${formatMoney(Number(it.last_purchase_rate))}` : ''}{it.supplier_name ? ` · ${s(it.supplier_name)}` : ''}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button onClick={next}>Continue scanning</Button>
            <Button variant="secondary" onClick={() => nav(`/${staff ? 'staff/' : ''}stock/${s(it.id)}/history`)}>History</Button>
            {canPrint && <Button variant="secondary" onClick={() => nav(`/barcode/print/${s(it.id)}`)}>Print label</Button>}
            <Button variant="secondary" onClick={() => nav(`/catalog/item/${s(it.id)}/edit`)}>Edit</Button>
            {!staff && <Button variant="secondary" onClick={() => nav(purchaseLink([s(it.id)]))}>Add to Purchase</Button>}
          </div>
        </Card>)}
      {phase.kind === 'idle' && !staff && (
        <section data-testid="scan-tools"><SectionTitle>More barcode tools</SectionTitle>
          <ListCard>
            {([['/barcode/bulk-print', 'Print labels in bulk', 'Choose items and print a sheet of labels'], ['/stock/missing-barcodes', 'Items missing labels', 'Find items with no barcode yet'], ['/barcode/audit-session', 'Stock audit by scanning', 'Scan shelves to check counts']] as const).map(([to, title, sub]) => (
              <li key={to}><button type="button" onClick={() => nav(to)} className="flex min-h-14 w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-surface2 active:bg-surface2"><RowText wrap title={title} sub={sub} /><ChevronRight className="size-4 shrink-0 text-muted" /></button></li>))}
          </ListCard></section>)}
      {assign && <AssignSheet code={assign} onClose={() => setAssign(null)} onAssigned={(id) => { setAssign(null); nav(`/catalog/item/${id}?source=scan`) }} />}
    </div>
  )
}

export function ScanHistoryPage() {
  const nav = useNavigate()
  const recent = loadRecentScans(30)
  return (
    <div data-testid="scan-history-page" className="mx-auto max-w-3xl">
      <PageHeader title="Scan history" />
      {recent.length === 0 ? <EmptyState title="No recent scans yet" message="Scan a barcode to start the on-device history." action={<Button onClick={() => nav('/barcode/scan')}>Scan barcode</Button>} />
        : <><p className="mb-2 px-1 text-sm text-muted">Recent on this device</p>
          <ListCard>{recent.map((r) => <li key={r.code}><button className="flex min-h-14 w-full items-center gap-2 px-4 py-2 text-left hover:bg-surface2 active:bg-surface2" onClick={() => nav(r.id ? `/catalog/item/${r.id}` : '/barcode/scan')}><RowText title={r.name || r.code} sub={r.code} /><ChevronRight className="size-4 shrink-0 text-muted" /></button></li>)}</ListCard></>}
    </div>
  )
}
