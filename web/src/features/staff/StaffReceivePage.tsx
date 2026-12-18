/** Port of staff_receive_shipment_page.dart (/staff/receive/:purchaseId): arrive (if needed) then verify each line. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { arrivePurchase, getTradePurchase, verifyPurchaseDelivery, type VerifyLineIn } from '@/features/purchase/api'
import { deliveryOf, deliveryReadyForOwnerCommit, isDeliveryCommitted, parseTradePurchase, type TradePurchase } from '@/features/purchase/domain/tradePurchase'
import { invalidatePurchases, purchaseKeys } from '@/features/purchase/queries'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, EmptyState, ErrorState, Input, PageHeader, SkeletonList, toast } from '@/ui'

const dFull = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export default function StaffReceivePage() {
  const { purchaseId = '' } = useParams()
  const bid = useBusinessId()
  const nav = useNavigate()
  const qc = useQueryClient()
  const back = () => nav('/staff/deliveries', { replace: true })
  const q = useQuery({
    queryKey: purchaseKeys.detail(bid, purchaseId),
    enabled: !!bid && !!purchaseId,
    queryFn: async ({ signal }) => parseTradePurchase(await getTradePurchase(bid, purchaseId, signal)),
  })
  const [recv, setRecv] = useState<Record<string, string>>({})
  const [dmg, setDmg] = useState<Record<string, string>>({})
  const [truck, setTruck] = useState('')
  const [driver, setDriver] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const seeded = useRef<string | null>(null)
  const p = q.data
  useEffect(() => {
    if (!p || seeded.current === p.id) return
    seeded.current = p.id
    setRecv(Object.fromEntries(p.lines.filter((l) => l.id).map((l) => [l.id, l.qty > 0 ? l.qty.toFixed(0) : ''])))
    setDmg(Object.fromEntries(p.lines.filter((l) => l.id).map((l) => [l.id, '0'])))
  }, [p])

  const submit = async (p: TradePurchase) => {
    if (saving) return
    const rows: VerifyLineIn[] = []
    for (const l of p.lines) {
      if (!l.id) continue
      const parsed = recv[l.id]?.trim() ? Number(recv[l.id]) : NaN
      const received = Number.isFinite(parsed) && parsed >= 0 ? parsed : l.qty
      const damaged = dmg[l.id]?.trim() ? Number(dmg[l.id]) : 0
      if (!Number.isFinite(damaged) || damaged < 0) return void toast.error('Damaged qty cannot be negative')
      if (damaged > received) return void toast.error(`Damaged qty cannot exceed received for ${l.itemName}`)
      rows.push({ line_id: l.id, received_qty: received, damaged_qty: damaged, return_qty: 0 })
    }
    if (!rows.length) return void toast.error('No lines to verify')
    const ds = deliveryOf(p)
    if (isDeliveryCommitted(p)) { toast.info('Already committed to stock'); return back() }
    if (deliveryReadyForOwnerCommit(ds)) { toast.info('Waiting for owner to commit verified qty to stock'); return back() }
    setSaving(true)
    try {
      if (ds === 'pending' || ds === 'dispatched' || ds === 'in_transit') await arrivePurchase(bid, p.id, { notes, truckNumber: truck, driverContact: driver })
      await verifyPurchaseDelivery(bid, p.id, rows, notes)
      void invalidatePurchases(qc, bid)
      toast.success(rows.some((r) => r.damaged_qty > 0) ? 'Received with discrepancies. Owner will review and commit stock.' : 'Received as ordered. Owner will commit stock to warehouse.')
      back()
    } catch (e) {
      toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Could not save receipt. Try again.')
    } finally { setSaving(false) }
  }

  let body
  if (q.isLoading) body = <SkeletonList rows={5} />
  else if (q.isError || !p) body = <ErrorState message="Could not load purchase. Check your connection, then retry." onRetry={() => void q.refetch()} />
  else if (isDeliveryCommitted(p)) body = <EmptyState title="Stock already committed" action={<Button onClick={back}>Back</Button>} />
  else if (deliveryReadyForOwnerCommit(deliveryOf(p))) body = <EmptyState title="Waiting for owner approval" message="You verified this shipment. Owner must commit to stock." action={<Button onClick={back}>Back</Button>} />
  else body = (
    <div className="flex flex-col gap-3 pb-4">
      <Card className="p-3.5">
        <p className="font-black" data-testid="receive-human-id">{p.humanId}</p>
        {p.supplierName && <p>{p.supplierName}</p>}
        <p className="text-body">{dFull.format(p.purchaseDate)}</p>
      </Card>
      <h2 className="font-extrabold">Verify each line</h2>
      {p.lines.filter((l) => l.id).map((l) => (
        <Card key={l.id} className="flex flex-col gap-2 p-3" data-testid="receive-line">
          <p className="font-extrabold">{l.itemName}</p>
          <p className="text-body">Ordered {l.qty.toFixed(0)} {l.unit}</p>
          <div className="grid grid-cols-2 gap-2.5">
            <Input label={`Received (${l.unit})`} inputMode="decimal" value={recv[l.id] ?? ''} onChange={(e) => setRecv((s) => ({ ...s, [l.id]: e.target.value }))} />
            <Input label={`Damaged (${l.unit})`} inputMode="decimal" value={dmg[l.id] ?? ''} onChange={(e) => setDmg((s) => ({ ...s, [l.id]: e.target.value }))} />
          </div>
        </Card>
      ))}
      <Input label="Truck number (optional)" value={truck} onChange={(e) => setTruck(e.target.value)} />
      <Input label="Driver name / contact (optional)" value={driver} onChange={(e) => setDriver(e.target.value)} />
      <Input label="Arrival notes (optional)" placeholder="Shortage, damage, partial receipt…" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <p className="rounded-md border border-border bg-primary-soft p-3">Enter received and damaged qty per line. Defaults match the PO — adjust only when counts differ.</p>
      <div className="flex gap-2.5">
        <Button variant="secondary" block disabled={saving} onClick={back}>Not yet</Button>
        <Button block loading={saving} onClick={() => void submit(p)}>Arrive &amp; verify</Button>
      </div>
    </div>
  )
  return (
    <div data-testid="staff-receive-page">
      <PageHeader title="Receive shipment" />
      {body}
    </div>
  )
}
