/** Port of purchase_history_rows.dart (_PurchaseRow + status line + meta line + days chip). */
import { clsx } from 'clsx'
import { AlertCircle, AlertTriangle, Clock, Hourglass, MoreVertical, TimerOff } from '@/ui/icons'
import { useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import { AGING_COLORS, agingBandFromDays, agingChipLabel, daysBetween, rowStripeColor, type AgingBand } from '../domain/deliveryAging'
import { HISTORY_PAYMENT_CHIP_LABEL, showQuickDeliver, showQuickPaid } from '../domain/historyPipeline'
import { purchaseItemHeadline, purchasePackSummary } from '../domain/packDisplay'
import { deliveryOf, DELIVERY_STATUS_LABEL, PURCHASE_STATUS_COLOR, statusOf, type TradePurchase } from '../domain/tradePurchase'
import { DeliveryBadge } from './DeliveryBadge'

const inr0 = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
export const formatInr0 = (n: number) => inr0.format(Math.round(n))

const AGING_ICON: Record<AgingBand, typeof Clock> = { neutral: Clock, warning: Hourglass, strong: AlertTriangle, critical: AlertCircle }

function MetaChip({ label, tone, icon: Icon, big }: { label: string; tone: 'error' | 'warning' | { bg: string; border: string; fg: string }; icon?: typeof Clock; big?: boolean }) {
  const style = typeof tone === 'string' ? undefined : { background: tone.bg, borderColor: tone.border, color: tone.fg }
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1 rounded-md border font-black leading-none',
        Icon ? 'px-[7px] py-[3px]' : 'px-1.5 py-[3px]',
        big ? 'text-base' : 'text-[0.8rem]',
        tone === 'error' && 'border-error bg-error-bg text-error',
        tone === 'warning' && 'border-warning bg-warning-bg text-warning',
      )}
      style={style}
    >
      {Icon && <Icon className="size-3.5" aria-hidden />}
      {label}
    </span>
  )
}

/** _purchaseHistoryDaysChip */
export function DaysChip({ p }: { p: TradePurchase }): ReactNode {
  if (p.remaining <= 1e-6) return null
  const st = statusOf(p)
  const today = new Date()
  const due = p.dueDate
  if (!p.isDelivered) {
    if (due) {
      const diff = daysBetween(today, due)
      if (diff < 0 || st === 'overdue') return <MetaChip label={diff < 0 ? `${-diff}d over` : 'Overdue'} tone="error" icon={TimerOff} />
    } else {
      if (st === 'overdue') return <MetaChip label="Overdue" tone="error" />
      if (st === 'due_soon') return <MetaChip label="Due soon" tone="warning" />
    }
    const wait = Math.max(0, daysBetween(p.purchaseDate, today))
    const band = agingBandFromDays(wait)
    return <MetaChip label={agingChipLabel(wait, band).toUpperCase()} tone={AGING_COLORS[band]} icon={AGING_ICON[band]} />
  }
  if (!due) {
    if (st === 'overdue') return <MetaChip label="Overdue" tone="error" />
    if (st === 'due_soon') return <MetaChip label="Due soon" tone="warning" />
    return null
  }
  const diff = daysBetween(today, due)
  const overdue = diff < 0 || st === 'overdue'
  const label = overdue ? (diff < 0 ? `${-diff}d overdue` : 'Due today') : diff === 0 ? 'Due today' : `Due in ${diff}d`
  return <MetaChip label={label} tone={overdue ? 'error' : 'warning'} />
}

export function PaymentBadge({ p }: { p: TradePurchase }) {
  const st = statusOf(p)
  const c = PURCHASE_STATUS_COLOR[st]
  return (
    <span className="inline-flex items-center rounded-full border px-2 py-[2px] text-xs font-bold uppercase leading-tight tracking-[0.2px]"
      style={{ color: c, background: `${c}1f`, borderColor: `${c}73` }}>
      {HISTORY_PAYMENT_CHIP_LABEL[st].toUpperCase()}
    </span>
  )
}

export interface RowActions {
  onTap: () => void
  onLongPress: () => void
  onEdit: () => void
  onMarkPaid: () => void
  onMarkDelivered: () => void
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
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <DaysChip p={p} />
            <PaymentBadge p={p} />
            {!p.isDelivered && p.remaining > 1e-6 && ds === 'pending'
              ? <span className="sr-only">{DELIVERY_STATUS_LABEL[ds]}</span>
              : <DeliveryBadge status={ds} compact />}
            {!selectMode && showQuickDeliver(p) && (
              <QuickBtn label="COMMIT STOCK" className="bg-warning-bg text-warning" onClick={actions.onMarkDelivered} />
            )}
            {!selectMode && showQuickPaid(p) && <QuickBtn label="PAY" className="bg-primary/10 text-primary" onClick={actions.onMarkPaid} />}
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

function QuickBtn({ label, className, onClick }: { label: string; className: string; onClick: () => void }) {
  return (
    <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onClick() }}
      className={clsx('inline-flex h-[2.25rem] min-w-14 items-center justify-center rounded-full px-3 text-xs font-black tracking-[0.2px]', className)}>
      {label}
    </button>
  )
}
