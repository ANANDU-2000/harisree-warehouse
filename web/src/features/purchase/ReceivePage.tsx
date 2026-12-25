/** Receive goods, for every role (/purchase/receive/:id and /staff/receive/:id): check quantities, one tap, stock is in. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useBusinessId, useIsStaff } from '@/auth/session'
import { AdviceLine, useSay } from '@/features/advisor/AdviceLine'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, EmptyState, ErrorState, formatDate, Input, PageHeader, SkeletonList, StickyActions, toast } from '@/ui'
import { createPurchaseDamageReport, getReceiveCheck, getTradePurchase, receivePurchase, type ReceiveCheck, type VerifyLineIn } from './api'
import { deliveryOf, isDeliveryCommitted, parseTradePurchase, type TradePurchase } from './domain/tradePurchase'
import { purchaseKeys } from './queries'
import { receiveWithUnitSetup, useCommitCtx } from './stockCommit'

const qtyText = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3))))
const many = (n: number, unit: string | null) => {
  const u = (unit ?? '').toLowerCase()
  return `${qtyText(n)} ${n === 1 || !/^(bag|tin|piece|box)$/.test(u) ? u : u === 'box' ? 'boxes' : `${u}s`}`
}
const clock = (v: string) => new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })

export default function ReceivePage() {
  const { purchaseId = '' } = useParams()
  const bid = useBusinessId()
  const staff = useIsStaff()
  const nav = useNavigate()
  const back = () => void nav(staff ? '/staff/deliveries' : `/purchase/detail/${purchaseId}`, { replace: true })
  const q = useQuery({
    queryKey: purchaseKeys.detail(bid, purchaseId),
    enabled: !!bid && !!purchaseId,
    queryFn: async ({ signal }) => parseTradePurchase(await getTradePurchase(bid, purchaseId, signal)),
  })
  const check = useQuery({
    queryKey: ['receive-check', bid, purchaseId],
    enabled: !!bid && !!purchaseId,
    queryFn: () => getReceiveCheck(bid, purchaseId),
    staleTime: 0,
  })
  const p = q.data
  let body
  if (q.isError || check.isError) body = <ErrorState message="Could not load this bill. Check your connection, then retry." onRetry={() => { void q.refetch(); void check.refetch() }} />
  else if (!p || !check.data) body = <SkeletonList rows={5} />
  else if (isDeliveryCommitted(p)) body = <EmptyState title="Already received" message="These goods are in System stock." action={<Button onClick={back}>Back</Button>} />
  else if (staff && deliveryOf(p) === 'partial') body = <EmptyState title="Waiting for the owner" message="You reported a short delivery. The owner will confirm it." action={<Button onClick={back}>Back</Button>} />
  else body = <ReceiveForm key={p.id} p={p} check={check.data} staff={staff} onDone={back} />
  return (
    <div data-testid="receive-page" className="mx-auto max-w-3xl">
      <PageHeader title="Receive goods" />
      {body}
    </div>
  )
}

function YesNo({ name, value, onChange }: { name: string; value: boolean | null; onChange: (v: boolean) => void }) {
  return (
    <div role="radiogroup" aria-label={name} className="flex shrink-0 gap-2">
      {[true, false].map((v) => (
        <button key={String(v)} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`min-h-11 min-w-16 rounded-xl px-4 font-semibold ${value === v ? 'bg-text text-white' : 'bg-surface2 text-text'}`}>{v ? 'Yes' : 'No'}</button>
      ))}
    </div>
  )
}

function ReceiveForm({ p, check, staff, onDone }: { p: TradePurchase; check: ReceiveCheck; staff: boolean; onDone: () => void }) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const ctx = useCommitCtx(bid)
  const lines = p.lines.filter((l) => l.id)
  const [recv, setRecv] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.id, qtyText(l.receivedQty ?? l.qty)])))
  const [dmg, setDmg] = useState<Record<string, string>>({})
  const [counted, setCounted] = useState<Record<string, boolean>>({})
  const [quick, setQuick] = useState<Record<string, boolean>>(() => Object.fromEntries(check.quick_adds.filter((x) => x.same_supplier).map((x) => [x.id, true])))
  const [more, setMore] = useState(false)
  const [truck, setTruck] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    if (saving) return
    const rows: VerifyLineIn[] = []
    for (const l of lines) {
      const got = Number((recv[l.id] ?? '').trim() || '0'), bad = Number((dmg[l.id] ?? '').trim() || '0')
      if (!Number.isFinite(got) || got < 0) return setError(`Enter the quantity received for ${l.itemName}`)
      if (!Number.isFinite(bad) || bad < 0 || bad > got) return setError(`Damaged cannot be more than received for ${l.itemName}`)
      rows.push({ line_id: l.id, received_qty: got, damaged_qty: bad, return_qty: 0 })
    }
    if (!rows.some((r) => r.received_qty > 0)) return setError('Enter the quantity you received')
    if (check.counts.some((c) => counted[c.item_id] === undefined)) return setError('Answer the question about the count first')
    setError(null)
    setSaving(true)
    try {
      const done = await receiveWithUnitSetup(ctx, p, () => receivePurchase(bid, p.id, {
        lines: rows, notes, truckNumber: truck,
        countedIncluded: check.counts.filter((c) => counted[c.item_id]).map((c) => c.item_id),
        quickAddIds: check.quick_adds.filter((x) => quick[x.id]).map((x) => x.id),
      }))
      if (!done) return
      const broken = lines.filter((l) => Number(dmg[l.id] || 0) > 0)
      for (const [i, l] of broken.entries()) {
        await createPurchaseDamageReport(bid, p.id, {
          item_name: l.itemName, qty_damaged: Number(dmg[l.id]), catalog_item_id: l.catalogItemId, unit: l.unit || 'piece', reason: 'other',
          notes: notes.trim() || null, emit_notification: i === broken.length - 1, damaged_items_in_batch: broken.length,
        }).catch(() => toast.error('Goods are received, but the damage report was not saved. Report it from the bill.'))
      }
      void qc.invalidateQueries()
      toast.success(deliveryOf(parseTradePurchase(done)) === 'stock_committed' ? 'Received. Stock is updated.' : 'Sent to the owner to confirm the shortage.')
      onDone()
    } catch (e) {
      setError(e instanceof ApiError ? friendlyApiError(e) : 'Could not save. Try again.')
    } finally { setSaving(false) }
  }

  const short = lines.filter((l) => Number(recv[l.id] || 0) < l.qty)
  const say = useSay()
  const worst = [...short].sort((a, b) => (b.qty - Number(recv[b.id] || 0)) / b.qty - (a.qty - Number(recv[a.id] || 0)) / a.qty)[0]
  const less = worst && many(worst.qty - Number(recv[worst.id] || 0), worst.unit)
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <div className="flex items-start gap-3 px-1">
        <div className="min-w-0 flex-1"><p className="font-semibold break-words">{p.supplierName || 'Supplier'}</p><p className="text-sm text-muted">{formatDate(p.purchaseDate.toISOString())}</p></div>
        <p className="shrink-0 text-sm font-bold whitespace-nowrap" data-testid="receive-human-id">{p.humanId}</p>
      </div>
      <p className="px-1 text-sm text-muted">Filled in as ordered. Change only what is different.</p>
      <div className="divide-y divide-border rounded-2xl border border-border bg-card px-4">
        {lines.map((l) => {
          const less = l.qty - Number(recv[l.id] || 0)
          return (
            <div key={l.id} className="grid gap-3 py-4 tablet:grid-cols-[1fr_20rem] tablet:items-center" data-testid="receive-line">
              <div className="min-w-0">
                <p className="font-semibold break-words">{l.itemName}</p>
                <p className="text-sm text-muted">Ordered {many(l.qty, l.unit)}{less > 0 && <b className="text-warning"> · {qtyText(less)} short</b>}</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input label={`Received (${l.unit})`} inputMode="decimal" value={recv[l.id] ?? ''} onChange={(e) => setRecv((s) => ({ ...s, [l.id]: e.target.value }))} />
                <Input label={`Damaged (${l.unit})`} inputMode="decimal" placeholder="0" value={dmg[l.id] ?? ''} onChange={(e) => setDmg((s) => ({ ...s, [l.id]: e.target.value }))} />
              </div>
            </div>
          )
        })}
      </div>
      {(check.counts.length > 0 || check.quick_adds.length > 0) && (
        <div className="divide-y divide-border rounded-2xl border border-border bg-card px-4" data-testid="receive-questions">
          {check.counts.map((c) => (
            <div key={c.item_id} className="flex flex-wrap items-center gap-3 py-4">
              <div className="min-w-56 flex-1">
                <p className="font-semibold">Were these goods already in the count?</p>
                <p className="text-sm text-muted">{c.item_name}: {c.counted_by || 'Staff'} counted {many(Number(c.counted_qty), c.unit)} at {clock(c.counted_at)}</p>
              </div>
              <YesNo name={`${c.item_name} already counted`} value={counted[c.item_id] ?? null} onChange={(v) => setCounted((s) => ({ ...s, [c.item_id]: v }))} />
            </div>
          ))}
          {check.quick_adds.map((x) => (
            <div key={x.id} className="flex flex-wrap items-center gap-3 py-4">
              <div className="min-w-56 flex-1">
                <p className="font-semibold">Are these the goods staff already added?</p>
                <p className="text-sm text-muted">{x.item_name}: {x.added_by || 'Staff'} added {many(Number(x.qty), x.unit)} at {clock(x.added_at)}</p>
              </div>
              <YesNo name={`${x.item_name} already added`} value={quick[x.id] ?? false} onChange={(v) => setQuick((s) => ({ ...s, [x.id]: v }))} />
            </div>
          ))}
        </div>
      )}
      {more ? (
        <div className="grid gap-3 tablet:grid-cols-2">
          <Input label="Truck number (optional)" value={truck} onChange={(e) => setTruck(e.target.value)} />
          <Input label="Note (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      ) : <button type="button" className="min-h-11 self-start px-1 font-semibold text-primary" onClick={() => setMore(true)}>Add truck or note</button>}
      {worst && !error && <AdviceLine tip={{ key: `short:${p.id}`, text: say(`${worst.itemName}: ${less} less than ordered. Count once more before you save.`, `${worst.itemName}: ഓർഡർ ചെയ്തതിനേക്കാൾ ${less} കുറവ്. സേവ് ചെയ്യുന്നതിന് മുമ്പ് ഒന്നുകൂടി എണ്ണൂ.`) }} />}
      {error && <p role="alert" className="rounded-xl bg-error-bg px-4 py-3 font-semibold text-error">{error}</p>}
      <StickyActions>
        <Button type="submit" block loading={saving}>{staff && short.length ? 'Send to owner' : 'Receive'}</Button>
      </StickyActions>
    </form>
  )
}
