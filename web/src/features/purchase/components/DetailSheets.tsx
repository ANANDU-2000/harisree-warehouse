/**
 * Sheets used by purchase_detail_page.dart: dispatch dialog, _markPaidSheet,
 * staff_verification_sheet.dart and purchase_damage_report_sheet.dart.
 */
import { useState } from 'react'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Input, Select, Sheet, Textarea } from '@/ui'
import { createPurchaseDamageReport, verifyPurchaseDelivery, type Row, type VerifyLineIn } from '../api'
import type { TradePurchase } from '../domain/tradePurchase'

export interface DispatchValues { truckNumber: string; driverContact: string; dispatchNote: string; markInTransit: boolean }

export function DispatchSheet({ open, onClose, onSave }: { open: boolean; onClose: () => void; onSave: (v: DispatchValues) => void }) {
  const [v, setV] = useState<DispatchValues>({ truckNumber: '', driverContact: '', dispatchNote: '', markInTransit: false })
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Mark dispatched"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={onClose}>Cancel</Button>
          <Button block onClick={() => onSave(v)}>Save</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Input label="Truck number (optional)" value={v.truckNumber} onChange={(e) => setV({ ...v, truckNumber: e.target.value })} />
        <Input label="Driver contact (optional)" value={v.driverContact} onChange={(e) => setV({ ...v, driverContact: e.target.value })} />
        <Textarea label="Dispatch note (optional)" rows={2} value={v.dispatchNote} onChange={(e) => setV({ ...v, dispatchNote: e.target.value })} />
        <label className="flex min-h-12 items-center gap-3 font-semibold">
          <input type="checkbox" className="size-5" checked={v.markInTransit} onChange={(e) => setV({ ...v, markInTransit: e.target.checked })} />
          Already in transit
        </label>
      </div>
    </Sheet>
  )
}

export function MarkPaidSheet({ open, remaining, onClose, onSave }: { open: boolean; remaining: number; onClose: () => void; onSave: (v: number) => void }) {
  const [text, setText] = useState(remaining.toFixed(2))
  const save = () => {
    const v = Number(text.trim())
    if (!text.trim() || !Number.isFinite(v) || v < 0) return onClose()
    onSave(v)
  }
  return (
    <Sheet open={open} onClose={onClose} title="Record payment" footer={<Button block onClick={save}>Save</Button>}>
      <Input label="Amount paid (total on purchase)" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
    </Sheet>
  )
}

const DAMAGE_REASONS: Record<string, string> = {
  torn_bag: 'Torn bag', wet_damage: 'Wet damage', wrong_item: 'Wrong item', short_weight: 'Short weight', other: 'Other',
}
interface LineState { received: string; damaged: boolean; damagedQty: string; reason: string; notes: string }

/** staff_verification_sheet.dart — resolves with the verify response, or null when closed. */
export function StaffVerificationSheet({ open, purchase, onClose, onDone }: { open: boolean; purchase: TradePurchase; onClose: () => void; onDone: (body: Row) => void }) {
  const bid = useBusinessId()
  const [notes, setNotes] = useState('')
  const [state, setState] = useState<Record<string, LineState>>(() =>
    Object.fromEntries(purchase.lines.filter((l) => l.id).map((l) => [l.id, { received: l.qty > 0 ? String(l.qty) : '', damaged: false, damagedQty: '', reason: 'torn_bag', notes: '' }])),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const patch = (id: string, p: Partial<LineState>) => setState((s) => ({ ...s, [id]: { ...s[id]!, ...p } }))

  const submit = async () => {
    if (saving) return
    const damagedLines: { lineId: string; catalogItemId: string | null; itemName: string; unit: string; qty: number; reason: string; notes: string }[] = []
    const payload: VerifyLineIn[] = []
    for (const l of purchase.lines) {
      const s = state[l.id]
      if (!s) continue
      const parsed = Number(s.received.trim())
      const r = s.received.trim() && Number.isFinite(parsed) && parsed >= 0 ? parsed : l.qty
      let d = 0
      if (s.damaged) {
        d = Number(s.damagedQty.trim()) || 0
        if (d <= 0) return setError('Enter damaged quantity for flagged items')
        damagedLines.push({ lineId: l.id, catalogItemId: l.catalogItemId, itemName: l.itemName || 'Item', unit: l.unit || 'piece', qty: d, reason: s.reason, notes: s.notes })
      }
      payload.push({ line_id: l.id, received_qty: r, damaged_qty: d, return_qty: 0 })
    }
    setSaving(true)
    setError(null)
    try {
      const body = await verifyPurchaseDelivery(bid, purchase.id, payload, notes)
      for (let i = 0; i < damagedLines.length; i++) {
        const dl = damagedLines[i]!
        await createPurchaseDamageReport(bid, purchase.id, {
          item_name: dl.itemName, qty_damaged: dl.qty, catalog_item_id: dl.catalogItemId, unit: dl.unit, reason: dl.reason,
          notes: dl.notes.trim() ? dl.notes : null, emit_notification: i === damagedLines.length - 1, damaged_items_in_batch: damagedLines.length,
        })
      }
      onDone(body)
    } catch (e) {
      setError(friendlyApiError(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Delivery report" footer={<Button block loading={saving} onClick={() => void submit()}>Submit delivery report</Button>}>
      <p className="text-body">Confirm received quantities. Flag damaged items — owner is notified.</p>
      {error && <p role="alert" className="mt-2 rounded-md border border-[#FCA5A5] bg-error-bg p-2 font-semibold text-error">{error}</p>}
      <div className="mt-3 flex flex-col gap-2">
        {purchase.lines.filter((l) => state[l.id]).map((l) => {
          const s = state[l.id]!
          const suffix = l.unit ? l.unit.toUpperCase() : undefined
          return (
            <div key={l.id} className="rounded-md border border-border p-3" data-testid="verify-line">
              <p className="font-bold">{l.itemName || 'Item'}</p>
              <div className="mt-2 flex flex-col gap-2">
                <Input label="Received qty" inputMode="decimal" suffix={suffix} value={s.received} onChange={(e) => patch(l.id, { received: e.target.value })} />
                <label className="flex min-h-12 items-center justify-between font-semibold">
                  Damaged
                  <input type="checkbox" role="switch" aria-label={`Damaged ${l.itemName}`} className="size-5" checked={s.damaged} onChange={(e) => patch(l.id, { damaged: e.target.checked })} />
                </label>
                {s.damaged && (
                  <>
                    <Input label="Damaged qty" inputMode="decimal" suffix={suffix} value={s.damagedQty} onChange={(e) => patch(l.id, { damagedQty: e.target.value })} />
                    <Select label="Reason" value={s.reason} onChange={(e) => patch(l.id, { reason: e.target.value })}
                      options={Object.entries(DAMAGE_REASONS).map(([value, label]) => ({ value, label }))} />
                    <Input label="Damage notes (optional)" value={s.notes} onChange={(e) => patch(l.id, { notes: e.target.value })} />
                  </>
                )}
              </div>
            </div>
          )
        })}
        <Textarea label="Delivery notes (optional)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
    </Sheet>
  )
}

const DAMAGE_TYPES: Record<string, string> = { damaged: 'Damaged', short: 'Short delivery', missing: 'Missing', returned: 'Returned' }

/** purchase_damage_report_sheet.dart */
export function DamageReportSheet({ open, purchaseId, initialItemName, onClose, onDone }: { open: boolean; purchaseId: string; initialItemName?: string | null; onClose: () => void; onDone: () => void }) {
  const bid = useBusinessId()
  const [item, setItem] = useState(initialItemName?.trim() ?? '')
  const [qty, setQty] = useState('')
  const [notes, setNotes] = useState('')
  const [type, setType] = useState('damaged')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    if (saving) return
    const q = Number(qty.trim())
    if (!item.trim()) return setError('Item name is required')
    if (!qty.trim() || !Number.isFinite(q) || q <= 0) return setError('Enter a valid quantity')
    setSaving(true)
    setError(null)
    try {
      await createPurchaseDamageReport(bid, purchaseId, { item_name: item, qty_damaged: q, damage_type: type, notes, emit_notification: true, damaged_items_in_batch: 1 })
      onDone()
    } catch (e) {
      setError(friendlyApiError(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Report damage / short delivery"
      footer={<Button block disabled={saving} onClick={() => void submit()}>{saving ? 'Submitting…' : 'Submit report'}</Button>}>
      <div className="flex flex-col gap-3">
        <Input label="Item name" value={item} onChange={(e) => setItem(e.target.value)} />
        <Input label="Quantity" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
        <div className="flex flex-wrap gap-2" role="group" aria-label="Damage type">
          {Object.entries(DAMAGE_TYPES).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={type === k} onClick={() => setType(k)}
              className={`min-h-11 rounded-full border px-4 font-semibold ${type === k ? 'border-primary bg-primary-soft text-primary' : 'border-border'}`}>{label}</button>
          ))}
        </div>
        <Textarea label="Notes (optional)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        {error && <p role="alert" className="font-semibold text-error">{error}</p>}
      </div>
    </Sheet>
  )
}
