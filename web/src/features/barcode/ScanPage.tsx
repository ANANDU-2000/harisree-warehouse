/** Port of barcode_scan_page.dart (+ result panel, scan session): camera, USB/BT wedge, manual lookup. */
import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useBusinessId, useIsStaff, usePermission } from '@/auth/session'
import { api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { formatStockQtyForUnit } from '@/features/stock/stockList'
import { Button, Card, Chip, Input, PageHeader, Sheet, toast, formatMoney } from '@/ui'
import { assignBarcode, isNotFound, loadRecentScans, lookupBarcode, pushRecentScan, type Obj, type RecentScan } from './barcodeApi'

type Phase = { kind: 'idle' } | { kind: 'looking'; code: string } | { kind: 'found'; code: string; item: Obj } | { kind: 'notfound'; code: string } | { kind: 'error'; code: string; message: string }
const s = (v: unknown) => (v == null ? '' : String(v))

function useCamera(onCode: (c: string) => void) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [on, setOn] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const cb = useRef(onCode); cb.current = onCode
  useEffect(() => {
    if (!on) return
    const stopFns: (() => void)[] = []
    let stop = false; let stream: MediaStream | null = null; let raf = 0; let last = { code: '', at: 0 }
    const emit = (code: string) => { const t = Date.now(); if (code === last.code && t - last.at < 2500) return; last = { code, at: t }; cb.current(code) }
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (stop || !videoRef.current) return
        videoRef.current.srcObject = stream; await videoRef.current.play()
        const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector
        if (BD) {
          const det = new BD({ formats: ['code_128', 'ean_13', 'ean_8', 'qr_code', 'upc_a', 'code_39'] })
          const loop = async () => { if (stop) return; try { const r = await det.detect(videoRef.current!); if (r[0]?.rawValue) emit(r[0].rawValue) } catch { /* frame not ready */ } raf = window.setTimeout(loop, 250) }
          void loop()
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser')
          const reader = new BrowserMultiFormatReader()
          const ctl = await reader.decodeFromVideoElement(videoRef.current, (res) => { if (res) emit(res.getText()) })
          const prev = stop; if (prev) ctl.stop()
          stopFns.push(() => ctl.stop())
        }
      } catch (e) { setErr(e instanceof Error && e.name === 'NotAllowedError' ? 'Camera permission denied. Use manual entry.' : 'Camera not available. Use manual entry.'); setOn(false) }
    })()
    return () => { stop = true; window.clearTimeout(raf); stopFns.forEach((f) => f()); stream?.getTracks().forEach((t) => t.stop()) }
  }, [on])
  return { videoRef, on, setOn, err }
}

function AssignSheet({ code, onClose, onAssigned }: { code: string; onClose: () => void; onAssigned: (id: string) => void }) {
  const bid = useBusinessId()
  const [q, setQ] = useState('')
  const list = useQuery({ queryKey: ['stock', bid, 'assign-pick', q], enabled: !!bid, queryFn: ({ signal }) => api<{ items?: Obj[] }>(bizPath(bid, '/stock/list'), { signal, query: { page: 1, per_page: 30, status: 'all', sort: 'name', ...(q.trim() ? { q: q.trim() } : {}) } }) })
  const pick = async (it: Obj) => { try { await assignBarcode(bid, s(it.id), code); toast.success(`Barcode ${code} assigned`); onAssigned(s(it.id)) } catch (e) { toast.error(friendlyApiError(e)) } }
  return (
    <Sheet open onClose={onClose} title={`Assign barcode ${code}`}>
      <Input label="Search items" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-2 max-h-80 space-y-1 overflow-auto">{(list.data?.items ?? []).map((it) => (
        <li key={s(it.id)}><button className="w-full rounded-lg border border-border p-3 text-left" onClick={() => void pick(it)} data-testid="assign-option"><span className="block font-bold">{s(it.name)}</span><span className="text-body">{s(it.item_code)}</span></button></li>))}</ul>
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
  const busy = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const run = useCallback(async (raw: string) => {
    const code = raw.trim()
    if (!code || busy.current) return
    busy.current = true
    setPhase({ kind: 'looking', code })
    try {
      const item = await lookupBarcode(bid, code)
      pushRecentScan({ id: s(item.id), name: s(item.name), code }); setRecent(loadRecentScans(8))
      setPhase({ kind: 'found', code, item })
    } catch (e) {
      setPhase(isNotFound(e) ? { kind: 'notfound', code } : { kind: 'error', code, message: friendlyApiError(e) })
    } finally { busy.current = false }
  }, [bid])
  const cam = useCamera((c) => void run(c))
  const next = () => { setPhase({ kind: 'idle' }); setManual(''); inputRef.current?.focus() }
  const it = phase.kind === 'found' ? phase.item : null
  const unit = s(it?.unit)
  return (
    <div data-testid="scan-page">
      <PageHeader title="Scan barcode" actions={<Button small variant="secondary" onClick={() => nav(staff ? '/staff/home' : '/barcode/scan-history')}>{staff ? 'Home' : 'History'}</Button>} />
      <Card className="mb-3 overflow-hidden p-0">
        {cam.on ? <video ref={cam.videoRef} className="aspect-video w-full bg-black object-cover" muted playsInline data-testid="scan-video" /> : <div className="grid aspect-video place-items-center bg-surface2 text-body">Camera is off</div>}
        <div className="flex gap-2 p-2"><Button small variant={cam.on ? 'secondary' : 'primary'} onClick={() => cam.setOn(!cam.on)}>{cam.on ? 'Stop camera' : 'Start camera'}</Button></div>
        {cam.err && <p role="alert" className="px-3 pb-2 text-sm font-semibold text-error">{cam.err}</p>}
      </Card>
      <form className="mb-3 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(manual) }}>
        <div className="flex-1"><Input ref={inputRef} label="Barcode or item code" value={manual} onChange={(e) => setManual(e.target.value)} autoFocus autoComplete="off" /></div>
        <Button type="submit" loading={phase.kind === 'looking'}>Look up</Button>
      </form>
      {phase.kind === 'idle' && recent.length > 0 && <div className="mb-3 flex flex-wrap gap-2" data-testid="scan-recent">{recent.map((r) => <Chip key={r.code} onClick={() => void run(r.code)}>{r.name || r.code}</Chip>)}</div>}
      {phase.kind === 'error' && <Card className="space-y-2 p-3.5" data-testid="scan-error"><p className="font-extrabold">Lookup failed</p><p className="text-body">{phase.message}</p><Button onClick={() => void run(phase.code)}>Retry</Button></Card>}
      {phase.kind === 'notfound' && (
        <Card className="space-y-2 p-3.5" data-testid="scan-notfound"><p className="font-extrabold">No item for {phase.code}</p><p className="text-body">Create an item with this barcode or assign it to an existing one.</p>
          <div className="flex flex-wrap gap-2">{!staff || canPrint ? <Button onClick={() => nav(`/catalog/quick-add-from-scan?code=${encodeURIComponent(phase.code)}`)}>Create new item</Button> : null}<Button variant="secondary" onClick={() => setAssign(phase.code)}>Assign to existing item</Button><Button variant="ghost" onClick={next}>Continue scanning</Button></div></Card>)}
      {it && (
        <Card className="space-y-2 p-3.5" data-testid="scan-result">
          <p className="text-xl font-extrabold">{s(it.name)}</p>
          <p className="text-body">Code {s(it.item_code) || (phase.kind === 'found' ? phase.code : '')}</p>
          <p className="font-bold">Stock {formatStockQtyForUnit(unit, Number(it.current_stock) || 0)} {unit.toUpperCase()}</p>
          {it.last_purchase_date != null && <p className="text-body">Last purchase {s(it.last_purchase_qty)} {s(it.last_purchase_unit)}{Number(it.last_purchase_rate) > 0 ? ` @ ${formatMoney(Number(it.last_purchase_rate))}` : ''}{it.supplier_name ? ` · ${s(it.supplier_name)}` : ''}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button onClick={next}>Continue scanning</Button>
            <Button variant="secondary" onClick={() => nav(`/${staff ? 'staff/' : ''}stock/${s(it.id)}/history`)}>History</Button>
            {canPrint && <Button variant="secondary" onClick={() => nav(`/barcode/print/${s(it.id)}`)}>Print label</Button>}
            {!staff && <Button variant="secondary" onClick={() => nav(`/catalog/item/${s(it.id)}/edit`)}>Edit</Button>}
            {!staff && <Button variant="secondary" onClick={() => nav(`/purchase/new?catalogItemId=${s(it.id)}`)}>Add to Purchase</Button>}
          </div>
        </Card>)}
      {assign && <AssignSheet code={assign} onClose={() => setAssign(null)} onAssigned={(id) => { setAssign(null); nav(`/catalog/item/${id}?source=scan`) }} />}
    </div>
  )
}

export function ScanHistoryPage() {
  const nav = useNavigate()
  const recent = loadRecentScans(30)
  return (
    <div data-testid="scan-history-page">
      <PageHeader title="Scan history" />
      <h2 className="mb-2 font-extrabold">Recent on device</h2>
      {recent.length === 0 ? <Card className="space-y-2 p-4 text-center"><p className="font-extrabold">No recent scans yet</p><p className="text-body">Scan a barcode to start the on-device history.</p><Button onClick={() => nav('/barcode/scan')}>Scan barcode</Button></Card>
        : <ul className="space-y-2">{recent.map((r) => <li key={r.code}><button className="block w-full text-left" onClick={() => nav(r.id ? `/catalog/item/${r.id}` : '/barcode/scan')}><Card className="p-3"><span className="block font-extrabold">{r.name || r.code}</span><span className="text-body">{r.code}</span></Card></button></li>)}</ul>}
    </div>
  )
}
