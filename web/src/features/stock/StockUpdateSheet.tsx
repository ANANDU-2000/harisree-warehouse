/**
 * Port of quick_stock_action_sheet.dart (showQuickStockActionSheet) + widgets/stock_update_mode_toggle.dart +
 * stock_undo_snackbar.dart, and widgets/opening_stock_set_sheet.dart (showOpeningStockSetSheet).
 */
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '@/api/client'
import { useBusinessId, useSession } from '@/auth/session'
import { Button, Sheet, toast } from '@/ui'
import { enqueueCount } from './offlineCounts'
import { formatStockQtyForUnit, type Obj } from './stockList'
import {
  approvalNote, composeReason, differenceText, getStockItem, historyLabel, itemIsFresh, lastPhysicalLabel, parseEnteredQty, parseStaleConflict,
  patchStockItemWithRetry, qtyErrorText, REASON_CHIPS, recordPhysicalCount, seedQty, setOpeningStock, sheetUnit, StaleStockConflict,
  STALE_STOCK_MESSAGE, StockIntegrityError, stockDisplayPrimary, stockVersionOf, undoLastStockChange, validateOpening, type StockUpdateMode, type StockUpdateRequest,
} from './stockUpdate'

/** invalidateStockRowSaveSurfaces: list, counts, changes feed, item activity/detail. */
export function invalidateStockSurfaces(qc: QueryClient, bid: string) {
  void qc.invalidateQueries({ queryKey: ['stock', bid] })
  void qc.invalidateQueries({ queryKey: ['home', bid] })
}

const errMsg = (e: unknown) => (e instanceof StaleStockConflict || parseStaleConflict(e) ? STALE_STOCK_MESSAGE : e instanceof StockIntegrityError ? e.message : e instanceof Error ? e.message : 'Could not save stock')
/** _writeOutcomeIsUncertain: timeouts / transport errors (no server answer). */
const uncertain = (e: unknown) => (e instanceof ApiError && e.status === 0) || !(e instanceof ApiError) && !(e instanceof StaleStockConflict) && !(e instanceof StockIntegrityError)


export function StockUpdateSheet({ req, onClose }: { req: StockUpdateRequest | null; onClose: () => void }) {
  const title = String(req?.item.name ?? 'Update stock')
  return (
    <Sheet open={!!req} onClose={onClose} title={title}>
      {req && <UpdateBody key={String(req.item.id)} req={req} onClose={onClose} />}
    </Sheet>
  )
}

function UpdateBody({ req, onClose }: { req: StockUpdateRequest; onClose: () => void }) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const business = useSession((s) => s.business)
  const superAdmin = useSession((s) => !!s.profile?.is_super_admin)
  const allowSystem = req.allowSystem ?? true
  const [item, setItem] = useState<Obj>(req.item)
  const [mode, setMode] = useState<StockUpdateMode>(allowSystem ? (req.mode ?? 'physical') : 'physical')
  const unit = sheetUnit(item)
  const ul = unit.toUpperCase()
  const [qty, setQty] = useState(() => formatStockQtyForUnit(unit, seedQty(req.item, mode)))
  const [notes, setNotes] = useState('')
  const [reason, setReason] = useState<[string, string]>(mode === 'physical' ? ['Physical count', 'verification'] : ['Correction', 'correction'])
  const [touched, setTouched] = useState(false)
  const edited = useRef(false) // a late refresh must not overwrite what the user already typed
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const qtyRef = useRef<HTMLInputElement>(null)
  const id = String(item.id ?? '').trim()

  // initial refresh from GET /stock/{id} unless the row is fresh.
  useEffect(() => {
    if (req.skipInitialRefresh || itemIsFresh(req.item) || !id) return
    let live = true
    setRefreshing(true)
    getStockItem(bid, id)
      .then((fresh) => { if (!live) return; setItem(fresh); if (!edited.current) setQty(formatStockQtyForUnit(sheetUnit(fresh), seedQty(fresh, mode))); setRefreshing(false) })
      .catch(() => { if (!live) return; setRefreshing(false); setRefreshError('Could not refresh stock — using last known values') })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once on open, like initState
  }, [])

  const changeMode = (m: StockUpdateMode) => {
    setMode(m)
    setQty(formatStockQtyForUnit(unit, seedQty(item, m)))
    setReason(m === 'physical' ? ['Physical count', 'verification'] : ['Correction', 'correction'])
  }
  const system = Number(item.current_stock)
  const systemSafe = Number.isFinite(system) ? system : 0
  const entered = parseEnteredQty(qty)
  const qtyError = touched || qty.trim() === '' ? qtyErrorText(qty) : null
  const canSave = !saving && !!id && entered != null
  const phys = item.physical_stock_qty == null ? null : Number(item.physical_stock_qty)
  const physVsSystem = phys == null || !Number.isFinite(phys) ? null : phys - systemSafe
  const history = historyLabel(item)
  const lastPhys = lastPhysicalLabel(item)
  const banner = mode === 'physical'
    ? differenceText('Difference', 'Difference: enter a quantity to compare with system stock', entered, systemSafe, 'system', unit)
    : differenceText('Variance', 'Variance: enter a quantity to see change vs current system stock', entered, systemSafe, 'current', unit)

  const save = async () => {
    setTouched(true)
    if (!id) { toast.error('Item missing — close and try again'); return }
    if (entered == null || saving) return
    setSaving(true)
    const name = String(item.name ?? '').trim() || String(item.item_code ?? '') || 'Item'
    const key = `stock-save:${id}:${Date.now()}`
    const [label, type] = reason
    const note = notes.trim()
    const version = stockVersionOf(item)
    onClose() // Dart pops first, then completes the save in the background.
    try {
      if (mode === 'system') {
        await patchStockItemWithRetry(bid, id, { newQty: entered, adjustmentType: type || 'correction', reason: composeReason(label, note), version, idempotencyKey: key })
        invalidateStockSurfaces(qc, bid)
        toast.action(`System stock updated — ${name}`, {
          label: 'Undo',
          run: () => {
            undoLastStockChange(bid, id)
              .then(() => { invalidateStockSurfaces(qc, bid); toast.success('Change undone') })
              .catch(() => toast.error('Could not undo — change may be too old'))
          },
        })
      } else {
        await recordPhysicalCount(bid, id, entered, composeReason(label, note), key)
        invalidateStockSurfaces(qc, bid)
        toast.success('Physical saved — system ledger unchanged. Switch to System to update ledger qty.')
      }
    } catch (e) {
      invalidateStockSurfaces(qc, bid)
      if (uncertain(e) && mode === 'physical') { enqueueCount({ bid, itemId: id, qty: entered, note: composeReason(label, note), key }); toast.info('No connection. Count saved on this phone and will sync automatically.'); return }
      if (uncertain(e)) { toast.info('Save is still completing — the stock list will refresh shortly.'); return }
      toast.error(errMsg(e))
    }
  }

  return (
    <form className="flex flex-col gap-3" data-testid="stock-update-sheet" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <div>
        <p className="text-xl font-extrabold text-text">{String(item.name ?? '').trim() || 'Item'}</p>
        {String(item.item_code ?? item.sku ?? item.barcode ?? '').trim() && <p className="text-body">{`Product code: ${String(item.item_code ?? item.sku ?? item.barcode).trim()}`}</p>}
        <p className="text-body">{`Warehouse: ${business?.branding_title?.trim() || business?.name || 'Warehouse'}`}</p>
      </div>
      {refreshing && <div className="h-0.5 animate-pulse bg-primary" aria-hidden />}
      {refreshError && <p className="text-sm text-warning">{refreshError}</p>}
      <p className="text-lg">
        <span className="font-semibold text-body">{mode === 'physical' ? 'Current physical: ' : 'System quantity: '}</span>
        <b className={mode === 'physical' ? 'text-[#0f766e]' : 'text-info'} data-testid="stock-update-current">
          {mode === 'system' ? `${formatStockQtyForUnit(unit, systemSafe)} ${ul}` : stockDisplayPrimary(seedQty(item, 'physical'), unit)}
        </b>
      </p>
      {mode === 'physical' ? (
        <>
          <p className="text-sm text-body">{`System (from purchases/delivery): ${formatStockQtyForUnit(unit, systemSafe)} ${ul} (unchanged by this save)`}</p>
          <p className="text-sm text-muted">Diff = floor remaining − system. Daily edits update Physical only.</p>
          {lastPhys && <p className="text-sm font-semibold text-body">{lastPhys}</p>}
        </>
      ) : (
        <>
          <p className="text-sm text-body">{phys == null ? 'Physical quantity: — (no count recorded)' : `Physical quantity: ${formatStockQtyForUnit(unit, phys)} ${ul}`}</p>
          {physVsSystem != null && (
            <p className={clsx('text-sm font-semibold', Math.abs(physVsSystem) < 0.001 ? 'text-body' : physVsSystem > 0 ? 'text-success' : 'text-error')}>
              {`Ledger variance (physical − system): ${physVsSystem > 0.001 ? '+' : ''}${formatStockQtyForUnit(unit, physVsSystem)} ${ul}`}
            </p>
          )}
        </>
      )}
      {history && <p className="text-sm text-muted">{history}</p>}
      {mode === 'system' && <p className="text-sm font-semibold text-body">{approvalNote(business?.role, superAdmin)}</p>}

      {/* StockUpdateModeToggle */}
      {allowSystem ? (
        <div className="flex flex-col gap-1">
          <div role="radiogroup" aria-label="Update mode" className="grid grid-cols-2 gap-1 rounded-lg border-2 border-border p-1">
            {(['physical', 'system'] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} disabled={saving} onClick={() => changeMode(m)}
                className={clsx('min-h-11 rounded-md font-bold', mode === m ? 'bg-primary text-white' : 'text-body hover:bg-surface2')}>{m === 'physical' ? 'Physical' : 'System'}</button>
            ))}
          </div>
          <p className="text-sm text-muted">{mode === 'physical' ? 'Physical count — warehouse floor qty. Does not change system ledger.' : 'System stock — ERP ledger qty. Owner gets notified when staff edits this.'}</p>
        </div>
      ) : (
        <span className="self-start rounded-full bg-primary-soft px-3 py-1 font-bold text-primary">Physical count</span>
      )}
      <hr className="border-border" />
      <label className="flex flex-col gap-1">
        <span className="font-bold text-text">{mode === 'system' ? 'Entered system quantity' : 'Floor remaining (Physical)'}</span>
        <span className="flex items-center rounded-lg border-2 border-border bg-card focus-within:border-primary">
          <input ref={qtyRef} autoFocus disabled={saving} inputMode="decimal" value={qty} aria-invalid={!!qtyError || undefined}
            aria-label={mode === 'system' ? 'Entered system quantity' : 'Floor remaining (Physical)'}
            onChange={(e) => { setTouched(true); edited.current = true; setQty(e.target.value.replace(/[^\d.,]/g, '')) }}
            className="min-h-12 min-w-0 flex-1 bg-transparent px-3 text-lg font-bold text-text outline-none" />
          <span className="px-3 font-bold text-muted">{ul}</span>
        </span>
        {qtyError && <span className="text-sm font-semibold text-error" role="alert">{qtyError}</span>}
      </label>
      <p data-testid="stock-update-diff" className={clsx('rounded-lg px-3 py-2 text-sm font-bold', banner.sign === 0 ? 'bg-surface2 text-body' : banner.sign > 0 ? 'bg-success-bg text-success' : 'bg-error-bg text-error')}>{banner.text}</p>
      {mode === 'system' && (
        <>
          <p className="font-bold text-text">Reason</p>
          <div className="flex flex-wrap gap-1.5">
            {REASON_CHIPS.map(([l, t]) => (
              <button key={l} type="button" aria-pressed={reason[0] === l} disabled={saving} onClick={() => setReason([l, t])}
                className={clsx('min-h-10 rounded-full border-2 px-3 font-semibold', reason[0] === l ? 'border-primary bg-primary-soft text-primary' : 'border-border text-body')}>{l}</button>
            ))}
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-bold text-text">Notes (optional)</span>
            <input value={notes} disabled={saving} onChange={(e) => setNotes(e.target.value)} className="min-h-12 rounded-lg border-2 border-border bg-card px-3 text-base text-text outline-none focus:border-primary" />
          </label>
        </>
      )}
      <div className="flex gap-2 pt-1">
        <Button variant="ghost" disabled={saving} onClick={onClose}>Cancel</Button>
        <Button type="submit" block disabled={!canSave} loading={saving}>{mode === 'system' ? 'SAVE SYSTEM STOCK' : 'SAVE PHYSICAL COUNT'}</Button>
      </div>
    </form>
  )
}

/** showOpeningStockSetSheet. */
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
