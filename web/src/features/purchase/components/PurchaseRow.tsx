/** Port of purchase_history_rows.dart (_PurchaseRow + status line + meta line + days chip). */
import { clsx } from 'clsx'
import { MoreVertical } from '@/ui/icons'
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { StatusBadge } from '@/ui'
import { agingBandFromDays, daysBetween, rowStripeColor } from '../domain/deliveryAging'
import { dueBadge } from '../domain/detailDisplay'
import { showQuickDeliver, showQuickPaid } from '../domain/historyPipeline'
import { purchaseItemHeadline, purchasePackSummary } from '../domain/packDisplay'
import { deliveryOf, isDeliveryCommitted, statusOf, type TradePurchase } from '../domain/tradePurchase'

const inr0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
export const formatInr0 = (n: number) => inr0.format(Math.round(n))

type Tone = 'neutral' | 'success' | 'warning' | 'error' | 'info'
/** Where the goods are, in one chip. */
function deliveryChip(p: TradePurchase): { text: string; tone: Tone } | null {
  const ds = deliveryOf(p), st = statusOf(p)
  if (st === 'cancelled' || ds === 'cancelled') return { text: 'Cancelled', tone: 'neutral' }
  if (st === 'draft') return { text: 'Draft', tone: 'neutral' }
  if (isDeliveryCommitted(p)) return { text: 'Received', tone: 'success' }
  if (ds === 'partial') return { text: 'Short, check it', tone: 'warning' }
  if (ds === 'arrived' || ds === 'staff_verifying' || ds === 'staff_verified') return { text: 'Arrived', tone: 'warning' }
  const days = Math.max(0, daysBetween(p.purchaseDate, new Date()))
  const wait = days > 0 ? ` · ${days} ${days === 1 ? 'day' : 'days'}` : ''
  const band = agingBandFromDays(days)
  return { text: `${ds === 'pending' ? 'Not received' : 'On the way'}${wait}`, tone: band === 'neutral' ? 'neutral' : band === 'critical' ? 'error' : 'warning' }
}
/** What is owed, in one chip. */
function paymentChip(p: TradePurchase): { text: string; tone: Tone } | null {
  const st = statusOf(p)
  if (st === 'cancelled' || st === 'draft') return null
  if (st === 'paid' || p.remaining <= 0.009) return { text: 'Paid', tone: 'success' }
  const due = dueBadge(p)
  if (!due) return { text: p.paidAmount > 0 ? 'Part paid' : 'Unpaid', tone: 'neutral' }
  return { text: due.text, tone: due.tone === 'info' ? 'neutral' : due.tone }
}

export interface RowActions {
  onTap: () => void
  onLongPress: () => void
  onEdit: () => void
  onMarkPaid: () => void
  onReceive: () => void
  onDelete: () => void
  onShare: () => void
}

export function PurchaseRow({ p, selectMode, selected, highlighted, actions }: {
  p: TradePurchase
  selectMode: boolean
  selected: boolean
  highlighted: boolean
  actions: RowActions
}) {
  const st = statusOf(p)
  const ds = deliveryOf(p)
  const cancelled = st === 'cancelled' || ds === 'cancelled'
  const supp = p.supplierName ?? p.supplierId ?? '—'
  const headline = purchaseItemHeadline(p)
  const pack = purchasePackSummary(p)
  const broker = (p.brokerName ?? '').trim()
  const stripe = rowStripeColor(p)
  const [open, setOpen] = useState(false)
  // Swipe (Slidable end pane) + long-press, via pointer events.
  const start = useRef<{ x: number; y: number; t: number } | null>(null)
  const longTimer = useRef<number | null>(null)
  const longFired = useRef(false)
  const clearLong = () => { if (longTimer.current) window.clearTimeout(longTimer.current); longTimer.current = null }
  const onDown = (e: RPointerEvent) => {
    start.current = { x: e.clientX, y: e.clientY, t: Date.now() }
    longFired.current = false
    clearLong()
    longTimer.current = window.setTimeout(() => { longFired.current = true; actions.onLongPress() }, 500)
  }
  const onMove = (e: RPointerEvent) => {
    if (!start.current) return
    const dx = e.clientX - start.current.x, dy = e.clientY - start.current.y
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) clearLong()
    if (!selectMode && dx < -60 && Math.abs(dy) < 30) { setOpen(true); start.current = null }
    if (dx > 40 && open) { setOpen(false); start.current = null }
  }
  const onUp = () => { clearLong(); start.current = null }

  const pane = !selectMode && (
    <div className={clsx('absolute inset-y-0 right-0 flex transition-transform', open ? 'translate-x-0' : 'translate-x-full')} aria-hidden={!open}>
      {[
        { label: 'Edit', bg: 'bg-primary', fn: actions.onEdit },
        { label: 'Paid', bg: 'bg-primary', fn: actions.onMarkPaid },
        { label: 'Share', bg: 'bg-[#009688]', fn: actions.onShare },
        { label: 'Del', bg: 'bg-error', fn: actions.onDelete },
      ].map((a) => (
        <button key={a.label} type="button" tabIndex={open ? 0 : -1} onClick={() => { setOpen(false); a.fn() }}
          className={clsx('w-16 text-sm font-bold text-white', a.bg)}>
          {a.label}
        </button>
      ))}
    </div>
  )

  return (
    <div className="relative overflow-hidden border-b border-border" data-testid="purchase-row" data-purchase-id={p.id}>
      <div
        role="button"
        tabIndex={0}
        aria-pressed={selectMode ? selected : undefined}
        aria-label={`${supp} ${p.humanId}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onContextMenu={(e) => { e.preventDefault(); actions.onLongPress() }}
        onClick={() => { if (longFired.current) { longFired.current = false; return } if (open) return setOpen(false); actions.onTap() }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); actions.onTap() } }}
        className={clsx(
          'flex min-h-16 cursor-pointer select-none items-start gap-2 py-2.5 pr-2 pl-3 outline-offset-[-2px] transition-transform',
          highlighted ? 'bg-primary-soft' : selected ? 'bg-primary-soft2' : 'bg-card hover:bg-white',
          open && '-translate-x-64',
        )}
        style={stripe ? { borderLeft: `3px solid ${stripe}` } : undefined}
      >
        {selectMode && (
          <input type="checkbox" checked={selected} readOnly tabIndex={-1} aria-hidden className="mt-1 size-5 accent-[var(--color-primary)]" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={clsx('min-w-0 flex-1 truncate text-[15px] font-semibold uppercase leading-tight text-text', cancelled && 'line-through decoration-muted')}>
              {supp}
            </span>
            <span className={clsx('shrink-0 text-right text-base font-bold leading-none text-text tabular-nums', cancelled && 'line-through decoration-muted')}>
              {formatInr0(p.totalAmount)}
            </span>
          </div>
          <p className="mt-0.5 flex min-w-0 items-center text-sm text-body">
            {p.humanId && <span className="shrink-0 font-bold text-text">{p.humanId}</span>}
            {p.humanId && headline && <Dot />}
            {headline && <span className="truncate">{headline}</span>}
          </p>
          {(pack || broker) && (
            <p className="mt-0.5 flex min-w-0 items-center text-sm">
              {pack && <span className="truncate font-bold text-primary">{pack}</span>}
              {pack && broker && <Dot />}
              {broker && <span className="truncate font-semibold text-body">{broker}</span>}
            </p>
          )}
          <div className="mt-1 flex items-center gap-2">
            <span className="flex min-w-0 flex-1 flex-wrap gap-1.5">{[deliveryChip(p), paymentChip(p)].map((x) => x && <StatusBadge key={x.text} tone={x.tone}>{x.text}</StatusBadge>)}</span>
            {!selectMode && (showQuickDeliver(p) ? <QuickBtn label="Receive" onClick={actions.onReceive} />
              : showQuickPaid(p) && <QuickBtn label="Pay" onClick={actions.onMarkPaid} />)}
          </div>
        </div>
        {!selectMode && (
          <button type="button" aria-label="Row actions" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o) }}
            onPointerDown={(e) => e.stopPropagation()}
            className="grid size-10 shrink-0 place-items-center rounded-md text-muted hover:bg-surface2">
            <MoreVertical className="size-5" aria-hidden />
          </button>
        )}
      </div>
      {pane}
    </div>
  )
}

const Dot = () => <span className="px-[5px] text-[#bdbdbd]" aria-hidden>•</span>

function QuickBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onClick() }}
      className="ml-auto inline-flex h-9 min-w-16 items-center justify-center rounded-full bg-primary-soft px-4 text-sm font-semibold text-primary">
      {label}
    </button>
  )
}
