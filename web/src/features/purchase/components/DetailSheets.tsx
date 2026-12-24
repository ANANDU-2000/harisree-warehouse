/** Bill page sheets: on the way, record payment, report damage. */
import { useState } from 'react'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Input, Sheet, Textarea } from '@/ui'
import { createPurchaseDamageReport } from '../api'

export interface DispatchValues { truckNumber: string; driverContact: string; dispatchNote: string; markInTransit: boolean }

export function DispatchSheet({ open, onClose, onSave }: { open: boolean; onClose: () => void; onSave: (v: DispatchValues) => void }) {
  const [v, setV] = useState<DispatchValues>({ truckNumber: '', driverContact: '', dispatchNote: '', markInTransit: false })
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Mark on the way"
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
        <Textarea label="Note (optional)" rows={2} value={v.dispatchNote} onChange={(e) => setV({ ...v, dispatchNote: e.target.value })} />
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
    <Sheet open={open} onClose={onClose} title="Record payment" size="full" footer={<Button block onClick={save}>Save</Button>}>
      <Input label="Amount paid (total on purchase)" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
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
    <Sheet open={open} onClose={onClose} title="Report damage / short delivery" size="full"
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
