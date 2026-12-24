import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useBusinessId } from '@/auth/session'
import { Button, Sheet, toast } from '@/ui'
import { formatStockQtyForUnit, type Obj } from './stockList'
import { invalidateStockSurfaces, setOpeningStock, validateOpening } from './stockUpdate'

export function OpeningStockSheet({ item, onClose, onSaved }: { item: Obj | null; onClose: () => void; onSaved?: () => void }) {
  return (
    <Sheet open={!!item} onClose={onClose} title={String(item?.name ?? 'Opening stock')}>
      {item && <OpeningBody key={String(item.id)} item={item} onClose={onClose} onSaved={onSaved} />}
    </Sheet>
  )
}
function OpeningBody({ item, onClose, onSaved }: { item: Obj; onClose: () => void; onSaved?: () => void }) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const id = String(item.id ?? '')
  const unit = String(item.stock_unit ?? item.unit ?? '').trim().toUpperCase()
  const locked = item.opening_stock_locked === true
  const current = item.opening_stock_qty == null ? 0 : Number(item.opening_stock_qty) || 0
  const [qty, setQty] = useState(formatStockQtyForUnit(unit, current))
  const [notes, setNotes] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<{ qty: string | null; reason: string | null }>({ qty: null, reason: null })
  const [saving, setSaving] = useState(false)
  const key = useRef(`opening-stock:${id}:${Date.now()}`)
  const save = async () => {
    if (saving) return
    const v = validateOpening(qty, current, locked, reason)
    setErrors({ qty: v.qtyError, reason: v.reasonError })
    if (v.qty == null) return
    const reasonNeeded = locked && Math.abs(v.qty - current) > 0.001
    setSaving(true)
    try {
      await setOpeningStock(bid, id, { qty: v.qty, override: locked, reason: reasonNeeded ? reason : reason.trim() || null, notes: notes.trim() || null, idempotency_key: key.current })
      invalidateStockSurfaces(qc, bid)
      onSaved?.()
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save opening stock')
    } finally {
      setSaving(false)
    }
  }
  const field = 'min-h-12 rounded-lg border-2 border-border bg-card px-3 text-base text-text outline-none focus:border-primary'
  return (
    <form className="flex flex-col gap-3" data-testid="opening-stock-sheet" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <div>
        <p className="text-xl font-extrabold text-text">{String(item.name ?? 'Item')}</p>
        {String(item.subcategory_name ?? '').trim() && <p className="text-body">{String(item.subcategory_name)}</p>}
        <p className="font-semibold text-body">{`Current opening: ${formatStockQtyForUnit(unit, current)} ${unit}`.trim()}</p>
      </div>
      <label className="flex flex-col gap-1"><span className="font-bold text-text">Opening stock</span>
        <span className="flex items-center rounded-lg border-2 border-border bg-card">
          <input inputMode="decimal" disabled={saving} value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d.,]/g, ''))} aria-label="Opening stock" className="min-h-12 min-w-0 flex-1 bg-transparent px-3 text-lg font-bold outline-none" />
          {unit && <span className="px-3 font-bold text-muted">{unit}</span>}
        </span>
        {errors.qty && <span role="alert" className="text-sm font-semibold text-error">{errors.qty}</span>}
      </label>
      <label className="flex flex-col gap-1"><span className="font-bold text-text">Warehouse notes (optional)</span>
        <input disabled={saving} value={notes} onChange={(e) => setNotes(e.target.value)} className={field} />
      </label>
      {locked && (
        <label className="flex flex-col gap-1"><span className="font-bold text-text">Reason (required if changing locked value)</span>
          <input disabled={saving} value={reason} onChange={(e) => setReason(e.target.value)} className={field} aria-invalid={!!errors.reason || undefined} />
          {errors.reason && <span role="alert" className="text-sm font-semibold text-error">{errors.reason}</span>}
        </label>
      )}
      <Button type="submit" block loading={saving}>Save Opening Stock</Button>
    </form>
  )
}
