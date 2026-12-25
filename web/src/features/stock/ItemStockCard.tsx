/**
 * The one place to see and change an item's stock: phone stock tap, desktop pane, item page and scan result.
 * System = purchased and received (the book). Physical = on the shelf (last check + received since). Checking never changes System.
 */
import { unitWord } from '@/features/learning/learning'
import { AdviceLine, useSay } from '@/features/advisor/AdviceLine'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { ApiError } from '@/api/client'
import { useBusinessId, useIsStaff } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { purchaseLink } from '@/features/purchase/links'
import { Button, ErrorState, Sheet, SkeletonList, toast } from '@/ui'
import { Check, ChevronRight, Minus, Pencil, Plus, X } from '@/ui/icons'
import { enqueueCount } from './offlineCounts'
import { QuickPurchaseHost, useQuickPurchase } from './QuickPurchase'
import { OpeningStockSheet } from './OpeningStockSheet'
import { formatStockQtyForUnit, inHandQty, pendingDeliveryQty, stockDiff, suggestOrderQty, shortRelative, statusLabel, statusTone, TONE_TEXT, type Obj } from './stockList'
import {
  getStockItem, invalidateStockSurfaces, parseEnteredQty, parseStaleConflict, patchReorderLevel, patchStockItemWithRetry, recordPhysicalCount,
  StaleStockConflict, STALE_STOCK_MESSAGE, stockVersionOf, undoCount, undoLastStockChange, useItemCard, type CardField,
} from './stockUpdate'

const str = (v: unknown) => (v == null ? '' : String(v)).trim()
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const errText = (e: unknown) => (e instanceof StaleStockConflict || parseStaleConflict(e) ? STALE_STOCK_MESSAGE : friendlyApiError(e))
/** Timeout or no connection: the server never answered, so a retry with the same key is safe. */
const noAnswer = (e: unknown) => e instanceof ApiError && e.status === 0

/** A dialog moves focus when it opens; the plain attribute (React drops it) tells it which box to pick. */
const focusFirst = (el: HTMLInputElement | null) => { el?.setAttribute('autofocus', '') }

/** The grey secondary buttons at the bottom of the card. */
export const CARD_LINK = 'flex min-h-12 flex-1 items-center justify-center rounded-xl bg-surface2 px-3 tablet:max-w-56 font-semibold whitespace-nowrap text-text active:bg-border'

/** "7 sold or missing" / "5 extra" / "No change". */
/** A count this far from the app's own number is worth a second look: a third of it, and at least 5. */
export const farOff = (hand: number, counted: number) => Math.abs(hand - counted) >= Math.max(5, hand / 3)
export function gapText(expected: number, counted: number, unit: string): { text: string; tone: string } {
  const gap = expected - counted
  if (Math.abs(gap) < 0.001) return { text: 'No change', tone: 'text-body' }
  const q = `${formatStockQtyForUnit(unit, Math.abs(gap))} ${unit}`
  return gap > 0 ? { text: `${q} sold or missing`, tone: 'text-text' } : { text: `${q} extra`, tone: 'text-warning' }
}
/** Where the Physical number comes from. */
export function inHandSource(it: Obj, unit: string, now = new Date()): string {
  if (it.physical_stock_counted_at == null) return 'Not checked yet'
  const counted = num(it.physical_stock_qty)
  const since = inHandQty(it) - counted
  const when = shortRelative(it.physical_stock_counted_at, now)
  const by = str(it.physical_stock_counted_by)
  const base = `Checked ${formatStockQtyForUnit(unit, counted)}${by ? ` by ${by}` : ''}${when ? `, ${when}` : ''}`
  return Math.abs(since) < 0.001 ? base : `${base}, ${since > 0 ? '+' : ''}${formatStockQtyForUnit(unit, since)} received since`
}

function EditRow({ label, value, unit, onSave, testid, sub, startOpen }: { label: string; value: number; unit: string; onSave?: (v: number) => Promise<void>; testid: string; sub?: string; startOpen?: boolean }) {
  const [text, setText] = useState<string | null>(startOpen && onSave ? formatStockQtyForUnit(unit, value).replaceAll(',', '') : null)
  const [busy, setBusy] = useState(false)
  const v = parseEnteredQty(text ?? '')
  const save = async () => {
    if (v == null || busy || !onSave) return
    setBusy(true)
    try { await onSave(v); setText(null) } catch (e) { toast.error(errText(e)) } finally { setBusy(false) }
  }
  if (text != null) {
    return (
      <form className="flex min-h-14 basis-full items-center gap-2" data-testid={testid} onSubmit={(e) => { e.preventDefault(); void save() }}>
        <label className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap text-body">{label}
          <input autoFocus ref={focusFirst} onFocus={(e) => e.target.select()} inputMode="decimal" value={text} disabled={busy} onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ''))} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setText(null) } }}
            className="min-h-11 w-full min-w-0 rounded-lg border-2 border-primary bg-card px-3 text-lg font-bold text-text outline-none" />
        </label>
        <button type="submit" aria-label={`Save ${label}`} disabled={v == null || busy} className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary text-white disabled:opacity-40"><Check className="size-5" /></button>
        <button type="button" aria-label="Cancel" onClick={() => setText(null)} className="grid size-11 shrink-0 place-items-center rounded-lg bg-surface2"><X className="size-5" /></button>
      </form>
    )
  }
  const start = () => setText(formatStockQtyForUnit(unit, value).replaceAll(',', ''))
  if (sub != null) return <Tile label={label.replace(' stock', '')} name={label} sub={sub} value={formatStockQtyForUnit(unit, value)} testid={testid} onEdit={onSave ? start : undefined} />
  const shown = <><span className="flex-1 text-left text-body">{label}</span><b className="text-text">{`${formatStockQtyForUnit(unit, value)} ${unit}`}</b></>
  return onSave
    ? <button type="button" aria-label={`Edit ${label}`} data-testid={testid} onClick={start} className="flex min-h-12 w-full items-center gap-2">{shown}<Pencil className="size-4 text-primary" /></button>
    : <div data-testid={testid} className="flex min-h-12 items-center gap-2">{shown}</div>
}

/** One number of the System / Physical / Difference row. With a pencil it can be tapped to change it. */
function Tile({ label, name = label, sub, value, testid, valueId, onEdit, tone }: { label: string; name?: string; sub: string; value: string; testid?: string; valueId?: string; onEdit?: () => void; tone?: string }) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-1 text-sm font-semibold text-body">{label}{onEdit && <Pencil className="size-4 shrink-0 text-primary" />}</span>
      <span data-testid={valueId} className={clsx('block truncate text-2xl leading-tight font-black', tone ?? 'text-text')}>{value}</span>
      <span className="block text-xs text-muted">{sub}</span>
    </>
  )
  const box = 'min-w-0 flex-1 basis-0 rounded-xl border border-border bg-card px-3 py-2 text-left'
  return onEdit
    ? <button type="button" aria-label={`Edit ${name}`} data-testid={testid} onClick={onEdit} className={clsx(box, 'hover:border-primary active:bg-surface2')}>{body}</button>
    : <div data-testid={testid} className={box}>{body}</div>
}

export function ItemStockCard({ item: seed, onSaved, onLeave, onDraft, showName, autoFocus, field, full = true, actions }: {
  item: Obj
  /** Open with this number ready for typing. */
  field?: CardField | null
  /** After a count is saved (the sheet closes, the scanner gets ready for the next label). */
  onSaved?: () => void
  /** Before going to another page (the sheet closes). */
  onLeave?: () => void
  showName?: boolean
  autoFocus?: boolean
  /** True while a count is typed but not saved. */
  onDraft?: (unsaved: boolean) => void
  /** Show the link to the item page. */
  full?: boolean
  actions?: ReactNode
}) {
  const bid = useBusinessId()
  const isStaff = useIsStaff()
  const nav = useNavigate()
  const qc = useQueryClient()
  const id = str(seed.id)
  const live = useQuery({ queryKey: ['stock', bid, 'card', id], queryFn: () => getStockItem(bid, id), enabled: !!bid && !!id, staleTime: 0 })
  const it = live.data ?? seed
  const unit = (str(it.stock_unit) || str(it.unit) || 'piece').toUpperCase()
  const hand = inHandQty(it)
  const [draft, setDraft] = useState<string | null>(null) // null follows the live number; a refresh never overwrites typing
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRef('')
  const countRef = useRef<HTMLInputElement>(null)
  const unsaved = draft != null
  useEffect(() => { onDraft?.(unsaved) }, [unsaved, onDraft])
  const text = draft ?? formatStockQtyForUnit(unit, hand).replaceAll(',', '')
  const entered = parseEnteredQty(text)
  const say = useSay()
  const gap = entered == null ? null : gapText(hand, entered, unit)
  const diff = stockDiff(it)
  const order = suggestOrderQty(it)
  const pending = num(it.total_pending_delivery_qty) || (pendingDeliveryQty(it) ?? 0)
  const step = (d: number) => setDraft(String(Math.max(0, (entered ?? hand) + d)))
  const name = str(it.name) || 'Item'
  const go = (to: string) => { onLeave?.(); void nav(to) }

  const saveCount = async () => {
    if (entered == null || busy) return
    key.current ||= `count:${id}:${crypto.randomUUID()}`
    setBusy(true)
    const notes = str(note)
    try {
      const saved = await recordPhysicalCount(bid, id, entered, notes, key.current)
      toast.action(`${name}: ${formatStockQtyForUnit(unit, entered)} ${unit} on the shelf`, {
        label: 'Undo',
        run: () => void undoCount(bid, id, str(saved.id)).then(() => { invalidateStockSurfaces(qc, bid); toast.success('Count undone') }).catch((e) => toast.error(errText(e))),
      })
    } catch (e) {
      if (!noAnswer(e)) { toast.error(errText(e)); return }
      enqueueCount({ bid, itemId: id, qty: entered, note: notes, key: key.current })
      toast.info('No connection. Count saved on this phone and will sync automatically.')
    } finally { setBusy(false) }
    key.current = ''
    setDraft(null); setNote(null)
    invalidateStockSurfaces(qc, bid)
    onSaved?.()
  }
  const saveSystem = async (v: number) => {
    await patchStockItemWithRetry(bid, id, { newQty: v, adjustmentType: 'correction', reason: str(note) || 'Correction', version: stockVersionOf(it), idempotencyKey: `system:${id}:${crypto.randomUUID()}` })
    invalidateStockSurfaces(qc, bid)
    toast.action(`${name}: System is now ${formatStockQtyForUnit(unit, v)} ${unit}`, {
      label: 'Undo',
      run: () => void undoLastStockChange(bid, id).then(() => { invalidateStockSurfaces(qc, bid); toast.success('Change undone') }).catch(() => toast.error('Could not undo. The change may be too old.')),
    })
  }
  const saveReorder = async (v: number) => {
    await patchReorderLevel(bid, id, v)
    invalidateStockSurfaces(qc, bid)
    toast.success('Reorder level saved')
  }
  const openPending = () => {
    if (isStaff) return go('/staff/receive')
    const bill = it.last_purchase_delivered === false ? str(it.last_trade_purchase_id) : ''
    go(bill ? `/purchase/receive/${bill}` : '/purchase?filter=pending_delivery')
  }
  const meta = [str(it.item_code), str(it.rack_location) && `Rack ${str(it.rack_location)}`, str(it.subcategory_name) || str(it.category_name)].filter(Boolean).join(' · ')
  const big = 'grid size-12 shrink-0 place-items-center rounded-xl border-2 border-border bg-card active:bg-surface2'

  if (!live.data && seed.in_hand == null && seed.current_stock == null) {
    return live.isError ? <ErrorState message="Could not load this item. Check your connection, then retry." onRetry={() => void live.refetch()} /> : <SkeletonList rows={4} />
  }
  return (
    <div className="flex flex-col gap-3" data-testid="item-stock-card">
      {showName && <h2 className="text-xl font-extrabold break-words text-text">{name}</h2>}
      <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted">
        <b data-testid="item-status-chip" className={TONE_TEXT[statusTone(it)]}>{statusLabel(it)}</b>{meta && <span>{meta}</span>}
      </p>
      <div className="flex flex-wrap gap-2" data-testid="card-numbers">
        <EditRow label="System stock" sub="Purchased" testid="card-system" unit={unit} value={num(it.current_stock)} startOpen={field === 'system'} onSave={isStaff ? undefined : saveSystem} />
        <Tile label="Physical" sub={diff == null ? 'Not checked' : 'On the shelf'} value={diff == null ? '—' : formatStockQtyForUnit(unit, hand)} valueId="card-in-hand" onEdit={() => countRef.current?.focus()} />
        <Tile label="Difference" testid="card-diff" sub={diff == null ? 'Check first' : diff > 0 ? 'Sold or missing' : diff < 0 ? 'Extra' : 'Matching'} value={diff == null ? '—' : formatStockQtyForUnit(unit, Math.abs(diff))} tone={diff ? (diff < 0 ? 'text-error' : 'text-text') : 'text-muted'} />
      </div>
      <form className="btn-fill flex w-full max-w-md flex-col gap-2 rounded-xl bg-surface2/60 p-3" onSubmit={(e) => { e.preventDefault(); void saveCount() }}>
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={`count-${id}`} className="font-bold text-text">Physical stock now <span className="font-semibold text-muted">({unit})</span></label>
          {note == null && <button type="button" className="min-h-9 shrink-0 px-1 text-sm font-semibold text-link" onClick={() => setNote('')}>Add a note</button>}
        </div>
        <div className="flex gap-2">
          <button type="button" aria-label="One less" className={big} onClick={() => step(-1)}><Minus className="size-6" /></button>
          <input ref={(el) => { countRef.current = el; if (autoFocus || field === 'physical') focusFirst(el) }} id={`count-${id}`} data-testid="card-count" autoFocus={autoFocus || field === 'physical'} inputMode="decimal" autoComplete="off" value={text} disabled={busy} aria-invalid={entered == null || undefined}
            onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value.replace(/[^\d.,]/g, ''))}
            className="min-h-12 w-full min-w-0 rounded-xl border-2 border-border bg-card text-center text-2xl font-black text-text outline-none focus:border-primary" />
          <button type="button" aria-label="One more" className={big} onClick={() => step(1)}><Plus className="size-6" /></button>
        </div>
        <p className={clsx('min-h-5 text-center text-sm font-semibold', gap && draft == null ? 'text-muted' : gap?.tone ?? 'text-error')} role={gap ? undefined : 'alert'}>
          <span data-testid="card-gap">{gap ? (draft == null ? '' : gap.text) : 'Enter a quantity'}</span>
          {gap && draft == null && <span className="font-medium" data-testid="card-source">{inHandSource(it, unit)}</span>}
        </p>
        {draft != null && entered != null && it.physical_stock_counted_at != null && farOff(hand, entered) && <AdviceLine tip={{ key: `far:${id}:${entered}`, text: say(`The app has ${formatStockQtyForUnit(unit, hand)} ${unitWord(hand, unit)}. Count again?`, `ആപ്പിൽ ${formatStockQtyForUnit(unit, hand)} ${unitWord(hand, unit)} ഉണ്ട്. ഒന്നുകൂടി എണ്ണാമോ?`) }} />}
        {note != null && <input autoFocus aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-12 rounded-xl border-2 border-border bg-card px-3 outline-none focus:border-primary" />}
        <Button type="submit" block loading={busy} disabled={entered == null || !id}>Save physical stock</Button>
      </form>
      <div className="flex flex-col divide-y divide-border border-y border-border">
        {pending > 0.001 && (
          <button type="button" data-testid="card-pending" onClick={openPending} className="flex min-h-12 w-full items-center gap-2">
            <span className="flex-1 text-left text-body">On the way, not received</span><b className="text-[#7c3aed]">{`${formatStockQtyForUnit(unit, pending)} ${unit}`}</b><ChevronRight className="size-4 text-muted" />
          </button>
        )}
        <EditRow label="Reorder level" testid="card-reorder" unit={unit} value={num(it.reorder_level)} onSave={isStaff ? undefined : saveReorder} />
      </div>
      <div className="flex flex-wrap gap-2">
        {isStaff
          ? <button type="button" className={CARD_LINK} onClick={() => { onLeave?.(); useQuickPurchase.getState().open(it) }}>Add stock</button>
          : <button type="button" className={CARD_LINK} onClick={() => go(order > 0 ? purchaseLink([id], { qty: order }) : purchaseLink([id]))}>{order > 0 ? `Order ${formatStockQtyForUnit(unit, order)} ${unit}` : 'New purchase'}</button>}
        {full && <button type="button" className={CARD_LINK} onClick={() => go(`/catalog/item/${id}`)}>Item details</button>}
        {actions}
      </div>
    </div>
  )
}

/** Mounted once in the app shell: any page opens the card with `useItemCard.getState().open(item)`. */
export default function StockSheets() {
  const { item, field, close, opening, openOpening } = useItemCard()
  return (
    <>
      <Sheet open={!!item} onClose={close} title={str(item?.name) || 'Item'}>
        {item && <ItemStockCard key={str(item.id)} item={item} field={field} onSaved={close} onLeave={close} />}
      </Sheet>
      <QuickPurchaseHost />
      <OpeningStockSheet item={opening} onClose={() => openOpening(null)} />
    </>
  )
}
