/** Port of barcode_scan_page.dart (+ result panel, scan session): camera, USB/BT wedge, manual lookup. */
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, ScanLine, X } from '@/ui/icons'
import { useNavigate, useSearchParams } from 'react-router'
import { useBusinessId, useIsStaff, usePermission } from '@/auth/session'
import { api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { feedback } from '@/lib/feedback'
import { Illustration } from '@/ui/Illustrations'
import { CARD_LINK, ItemStockCard } from '@/features/stock/ItemStockCard'
import { Button, Card, Chip, EmptyState, Input, ListCard, PageHeader, RowText, SearchField, SectionTitle, Sheet, toast } from '@/ui'
import { assignBarcode, codeFromScan, isLabelToken, isNotFound, loadRecentScans, lookupBarcode, pushRecentScan, type Obj, type RecentScan } from './barcodeApi'

type Phase = { kind: 'idle' } | { kind: 'looking'; code: string } | { kind: 'found'; code: string; item: Obj; n: number } | { kind: 'notfound'; code: string } | { kind: 'error'; code: string; message: string }
const s = (v: unknown) => (v == null ? '' : String(v))

const FORMATS = ['code_128', 'ean_13', 'ean_8', 'qr_code', 'upc_a', 'upc_e', 'code_39', 'itf']
type Detector = { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> }

/** `onCode` returns false when it ignores a code, so the beep only means "got it". */
function useCamera(onCode: (c: string) => boolean) {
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
    const emit = (code: string) => { const t = Date.now(); if (code === last.code && t - last.at < 1500) return; last = { code, at: t }; if (cb.current(code)) feedback('scan') }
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

/**
 * A USB or Bluetooth scanner types the code like a very fast keyboard, then Enter. While the count field is ready,
 * that must open the scanned item, never save the code as a count of 8,901,234,567,890.
 * On a slow phone the keys can come slowly: a text with letters, or 8 digits and more, is a code at any speed.
 */
function useScannerKeys(active: boolean, onCode: (c: string) => void) {
  const cb = useRef(onCode); cb.current = onCode
  useEffect(() => {
    if (!active) return
    let buf = '', all = '', last = 0
    const clear = () => { buf = all = '' }
    const down = (e: KeyboardEvent) => {
      const fast = e.timeStamp - last < 50
      if (e.key === 'Enter') {
        const code = fast && (/[^\d.]/.test(buf) || buf.length >= 8) ? buf : all // a number typed just before is not a part of it
        const scanned = (fast && buf.length >= 4) || (code.length >= 4 && /[^\d.]/.test(code)) || /^\d{8,}$/.test(code)
        clear()
        if (scanned) { e.preventDefault(); e.stopPropagation(); cb.current(code) }
      } else if (e.key.length === 1) { buf = fast ? buf + e.key : e.key; all += e.key; last = e.timeStamp } else if (e.key === 'Backspace' || e.key === 'Tab') clear()
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('pointerdown', clear, true)
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('pointerdown', clear, true) }
  }, [active])
}

function AssignSheet({ code, onClose, onAssigned }: { code: string; onClose: () => void; onAssigned: () => void }) {
  const bid = useBusinessId()
  const [q, setQ] = useState('')
  const list = useQuery({ queryKey: ['stock', bid, 'assign-pick', q], enabled: !!bid, queryFn: ({ signal }) => api<{ items?: Obj[] }>(bizPath(bid, '/stock/list'), { signal, query: { page: 1, per_page: 30, status: 'all', sort: 'name', ...(q.trim() ? { q: q.trim() } : {}) } }) })
  const pick = async (it: Obj) => { try { await assignBarcode(bid, s(it.id), code); toast.success(`Barcode ${code} assigned`); onAssigned() } catch (e) { toast.error(friendlyApiError(e)) } }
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
  const count = useRef(0)
  const unsaved = useRef(false)
  const onDraft = useCallback((v: boolean) => { unsaved.current = v }, [])
  const hold = useRef({ code: '', until: 0 }) // the label just saved or closed, usually still in front of the camera
  const [sp] = useSearchParams()
  const inputRef = useRef<HTMLInputElement>(null)
  const run = useCallback(async (raw: string) => {
    const code = codeFromScan(raw)
    if (!code) return
    abort.current?.abort() // a newer scan wins; never wait on a stale lookup
    const ctl = new AbortController(); abort.current = ctl
    unsaved.current = false
    setPhase({ kind: 'looking', code })
    try {
      const item = await lookupBarcode(bid, code, ctl.signal)
      if (ctl.signal.aborted) return
      pushRecentScan({ id: s(item.id), name: s(item.name), code: isLabelToken(code) ? s(item.item_code) || code : code }); setRecent(loadRecentScans(8))
      setPhase({ kind: 'found', code, item, n: ++count.current })
    } catch (e) {
      if (ctl.signal.aborted) return
      feedback('error')
      setPhase(isNotFound(e) ? { kind: 'notfound', code } : { kind: 'error', code, message: friendlyApiError(e) })
    }
  }, [bid])
  const cam = useCamera((raw) => {
    const code = codeFromScan(raw); const now = Date.now()
    if (code === hold.current.code && now < hold.current.until) { hold.current.until = now + 3000; return false }
    if (phase.kind !== 'idle' && phase.code === code) return false
    if (phase.kind === 'found' && unsaved.current) return false // another label in view must not wipe a typed count
    void run(code)
    return true
  })
  useScannerKeys(phase.kind === 'found', (c) => { feedback('scan'); void run(c) })
  useEffect(() => { const c = sp.get('code'); if (c) void run(c) }, [sp, run])
  const next = () => {
    if (phase.kind !== 'idle') hold.current = { code: phase.code, until: Date.now() + 3000 }
    setPhase({ kind: 'idle' }); setManual('')
    if (!cam.on && window.matchMedia('(pointer: fine)').matches) setTimeout(() => inputRef.current?.focus()) // on a phone this would open the keyboard over the camera
  }
  const it = phase.kind === 'found' ? phase.item : null
  return (
    <div data-testid="scan-page" className="mx-auto max-w-3xl">
      <PageHeader title="Scan barcode" />
      {(!it || cam.on) && <section className="mb-3 overflow-hidden rounded-2xl border border-border bg-card">
        {cam.on ? (
          <div className="relative">
            <video ref={cam.videoRef} className={clsx('aspect-video w-full bg-black object-cover', it ? 'max-h-36' : 'max-h-80')} muted playsInline data-testid="scan-video" />
            <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
              <div className="h-1/2 w-3/5 rounded-2xl border-2 border-white/80 shadow-sm" />
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => cam.setOn(true)} className="flex aspect-video max-h-80 w-full flex-col items-center justify-center gap-2 bg-surface2 text-body">
            <span className="grid size-16 place-items-center rounded-full bg-primary text-white"><ScanLine className="size-8" /></span><span className="font-bold text-text">Start camera</span><span className="text-sm">or type the code below</span>
          </button>
        )}
        {cam.on && !it && <div className="flex gap-2 p-2"><Button className="flex-1" variant="secondary" onClick={() => cam.setOn(false)}>Stop camera</Button>{cam.torch != null && <Button className="flex-1" variant={cam.torch ? 'primary' : 'secondary'} onClick={() => void cam.toggleTorch()}>Torch {cam.torch ? 'on' : 'off'}</Button>}</div>}
        {cam.err && <p role="alert" className="px-4 py-2.5 text-sm font-semibold text-error">{cam.err}</p>}
      </section>}
      {!it && <form className="mb-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(manual) }}>
        <div className="min-w-0 flex-1 tablet:max-w-md"><Input ref={inputRef} label="Barcode or item code" placeholder="Type or paste a code" value={manual} onChange={(e) => setManual(e.target.value)} autoFocus autoComplete="off" /></div>
        <Button type="submit" loading={phase.kind === 'looking'}>Look up</Button>
      </form>}
      {phase.kind === 'idle' && recent.length > 0 && <>
        <SectionTitle action={!staff && <Button small variant="ghost" className="px-2" onClick={() => nav('/barcode/scan-history')}>History</Button>}>Recent scans</SectionTitle>
        <div className="mb-3 chip-row" data-testid="scan-recent">{recent.map((r) => <Chip key={r.code} onClick={() => void run(r.code)}>{r.name || r.code}</Chip>)}</div></>}
      {phase.kind === 'error' && <Card className="space-y-2 p-3.5" data-testid="scan-error"><p className="font-extrabold">Lookup failed</p><p className="text-body">{phase.message}</p><Button onClick={() => void run(phase.code)}>Retry</Button></Card>}
      {phase.kind === 'notfound' && (
        <Card className="space-y-3 p-4" data-testid="scan-notfound"><Illustration kind="scan" size={64} />
          {isLabelToken(phase.code)
            ? <><p className="font-extrabold">This item is no longer in the catalog</p><p className="text-body">Its label is old. Print a new label for the item that is on this shelf.</p></>
            : <><p className="font-extrabold break-all">No item has the code {phase.code}</p>
              <Button block onClick={() => setAssign(phase.code)}>Assign to existing item</Button>
              {(!staff || canPrint) && <Button block variant="secondary" onClick={() => nav(`/catalog/quick-add-from-scan?code=${encodeURIComponent(phase.code)}`)}>Create new item</Button>}</>}
          <Button block variant="ghost" onClick={next}>Continue scanning</Button></Card>)}
      {it && phase.kind === 'found' && (
        <Card className="page-in p-4" data-testid="scan-result">
          <div className="mb-2 flex items-start gap-2">
            <h2 className="min-w-0 flex-1 text-xl leading-tight font-extrabold break-words">{s(it.name)}</h2>
            <button type="button" aria-label="Continue scanning" onClick={next} className="-mt-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-full active:bg-surface2"><X className="size-5" /></button>
          </div>
          <ItemStockCard key={phase.n} item={it} autoFocus onDraft={onDraft} onSaved={next}
            actions={canPrint && <button type="button" className={CARD_LINK} onClick={() => nav(`/barcode/print/${s(it.id)}`)}>Print label</button>} />
        </Card>)}
      {phase.kind === 'idle' && !staff && (
        <section data-testid="scan-tools"><SectionTitle>More barcode tools</SectionTitle>
          <ListCard>
            {([['/barcode/bulk-print', 'Print labels in bulk', 'Choose items and print a sheet of labels'], ['/stock/missing-barcodes', 'Items missing labels', 'Find items with no barcode yet'], ['/barcode/audit-session', 'Stock audit by scanning', 'Scan shelves to check counts']] as const).map(([to, title, sub]) => (
              <li key={to}><button type="button" onClick={() => nav(to)} className="flex min-h-14 w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-surface2 active:bg-surface2"><RowText wrap title={title} sub={sub} /><ChevronRight className="size-4 shrink-0 text-muted" /></button></li>))}
          </ListCard></section>)}
      {assign && <AssignSheet code={assign} onClose={() => setAssign(null)} onAssigned={() => { setAssign(null); void run(assign) }} />}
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
