/** Port of item_detail_page.dart (route /catalog/item/:itemId): header, stock summary, quick actions, Overview | Purchases | Activity tabs. */
import { QuickPurchaseHost, useQuickPurchase } from '@/features/stock/QuickPurchase'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { AlertTriangle, ArrowLeft, ClipboardCheck, Cpu, FileText, History, MoreVertical, PackagePlus, Plus, QrCode, ReceiptText, RefreshCw, Search, ShoppingCart, Truck } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useBusinessId, useHasOwnerDashboard, useIsStaff, useSession } from '@/auth/session'
import { MetricStrip, TONE_TEXT } from '@/features/stock/StockPanels'
import { OpeningStockSheet, StockUpdateSheet, invalidateStockSurfaces } from '@/features/stock/StockUpdateSheet'
import { formatStockQtyNumber, type Obj } from '@/features/stock/stockList'
import { patchStockItemWithRetry, STALE_STOCK_MESSAGE, StaleStockConflict, stockVersionOf, useStockUpdateUi } from '@/features/stock/stockUpdate'
import { purchaseLink } from '@/features/purchase/links'
import { Button, EmptyState, ErrorState, Sheet, Skeleton, SkeletonList, toast } from '@/ui'
import {
  aggregateSuppliers, analyticsView, applyLedgerFilters, applyPurchaseRange, diffLabel, fetchItemActivity, fetchItemAudit, fetchItemBundle, fetchItemIntelligence,
  fetchItemPhysicalCounts, fetchItemPurchases, fmtQ, HISTORY_FILTERS, historyRows, historyRowView, itemDetailInitialTabIndex, itemDetailTabsForRole,
  itemTradeHistoryCommittedTotalsLine, itemTradeHistoryRows, itemTradeHistoryTotalsLine, LEDGER_KINDS, LEDGER_RANGES, ledgerRowView, patchReorderLevel,
  PURCHASE_RANGES, qtyText, snapshotFromStock, snapshotStatus, STATUS_CHIP, STATUS_TONE, stockAdjustmentTypeLabel, TIMELINE_KINDS, timelineFallbackTitle,
  timelineMatches, timeAgo, trackingParts, type HistoryFilter, type LedgerKind, type LedgerRange, type PurchaseRange, type TimelineKind,
} from './itemDetail'

const NOT_MIGRATED = 'This action opens in the next migration step.'
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const str = (v: unknown) => (v == null ? '' : String(v)).trim()
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const dmy = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
const dmyHm = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
const dmHm = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
const errMsg = (e: unknown, fb = 'Could not complete') => (e instanceof ApiError && typeof e.detail === 'string' ? e.detail : fb)

function Section({ title, action, children, testid }: { title: string; action?: ReactNode; children: ReactNode; testid?: string }) {
  return (
    <section data-testid={testid} className="rounded-2xl border border-border bg-card p-4">
      <div className="mb-2 flex items-center gap-2"><h2 className="flex-1 text-base font-bold text-text">{title}</h2>{action}</div>
      {children}
    </section>
  )
}
const Pill = ({ children }: { children: ReactNode }) => <span className="inline-flex items-center rounded-full bg-surface2 px-2.5 py-1 text-xs font-medium text-body">{children}</span>
const LinkBtn = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button type="button" onClick={onClick} className="min-h-11 rounded-md px-2 text-sm font-semibold text-link hover:bg-primary-soft">{children}</button>
function Seg<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: T[]; onPick: (v: T) => void }) {
  return (
    <label className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2 py-1 text-sm">
      <span className="text-muted">{label}:</span>
      <select aria-label={label} value={value} onChange={(e) => onPick(e.target.value as T)} className="bg-transparent font-semibold text-text focus:outline-none">
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  )
}
const Retry = ({ title, onRetry }: { title: string; onRetry: () => void }) => <ErrorState message={`${title}. Check your connection, then retry.`} onRetry={onRetry} />
const Chips = <T extends string>({ items, value, onPick }: { items: T[]; value: T; onPick: (v: T) => void }) => (
  <div className="chip-row mb-2">
    {items.map((f) => <button key={f} type="button" aria-pressed={value === f} onClick={() => onPick(f)} className={clsx('min-h-11 rounded-full border px-3.5 text-sm font-semibold', value === f ? 'border-primary bg-primary-soft text-primary' : 'border-border text-body')}>{f}</button>)}
  </div>
)

/* ---------------- stock summary (ItemStockSnapshotCard) ---------------- */
function SummaryLine({ label, value, sub, tone, emphasized }: { label: string; value: string; sub?: string; tone?: string; emphasized?: boolean }) {
  return (
    <div className="flex gap-3 py-1.5">
      <span className="w-2/5 text-sm text-muted">{label}</span>
      <span className="flex-1"><span className={clsx('block text-sm', emphasized ? 'font-extrabold' : 'font-bold', tone ?? 'text-text')}>{value}</span>{sub && <span className="block text-xs text-muted">{sub}</span>}</span>
    </div>
  )
}
export function ReorderSheet({ open, bid, itemId, current, onClose, onSaved }: { open: boolean; bid: string; itemId: string; current: number; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setV(current > 0 ? current.toFixed(0) : '') }, [open, current])
  const val = Number(v.trim())
  const ok = v.trim() !== '' && Number.isFinite(val) && val >= 0
  const save = async () => {
    if (busy || !ok) return
    setBusy(true)
    try { await patchReorderLevel(bid, itemId, val); onSaved(); onClose() } catch (e) { toast.error(errMsg(e, 'Could not save reorder level')) } finally { setBusy(false) }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Set Reorder Level" footer={<Button block loading={busy} disabled={!ok} onClick={() => void save()}>SAVE REORDER LEVEL</Button>}>
      <label className="flex flex-col gap-1 text-sm font-medium text-body">Reorder quantity
        <input autoFocus inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} className="min-h-14 rounded-md border border-border bg-card px-4 text-base text-text focus:border-primary focus:outline-none" />
      </label>
    </Sheet>
  )
}
function StockSummary({ bid, itemId, stock, onChanged }: { bid: string; itemId: string; stock: Obj; onChanged: () => void }) {
  const isOwner = useHasOwnerDashboard()
  const isStaff = useIsStaff()
  const navigate = useNavigate()
  const openOpening = useStockUpdateUi((s) => s.openOpening)
  const [reorderOpen, setReorderOpen] = useState(false)
  if (!Object.keys(stock).length) return null
  const snap = snapshotFromStock(stock)
  const unit = str(stock.stock_unit ?? stock.unit ?? 'piece') || 'piece'
  const physQty = num(stock.physical_stock_qty)
  const hasPhysical = physQty > 0.001 || stock.physical_stock_counted_at != null
  const diff = snap.diffQty
  const lifetimePending = num(stock.total_pending_delivery_qty)
  const pendingQty = lifetimePending > 0 ? lifetimePending : num(stock.pending_delivery_qty)
  const showOpeningCta = stock.opening_stock_set_at == null && stock.opening_stock_locked !== true
  const parts = trackingParts(stock, snap.openingQty)
  const diffTone = !Number.isFinite(diff) || Math.abs(diff) < 0.001 ? 'text-success' : diff < 0 ? 'text-error' : 'text-info'
  const by = snap.lastUpdatedBy
  const upd = snap.lastUpdatedAt
  return (
    <Section title="Stock summary" testid="item-summary" action={<span data-testid="item-diff-label" className="rounded-full bg-surface2 px-2.5 py-1 text-xs font-bold text-body">{diffLabel(snap)}</span>}>
      {parts.length > 0 && <p className="pb-2 text-xs text-muted">{parts.join(' · ')}</p>}
      <MetricStrip item={stock} />
      {showOpeningCta && (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-info-bg p-3">
          <span className="flex-1 text-sm text-info">{isOwner ? 'Opening stock not set — baseline before purchases' : 'Opening stock not set — ask owner/admin to set baseline'}</span>
          {isOwner && <LinkBtn onClick={() => openOpening({ ...stock, id: itemId })}>Set opening</LinkBtn>}
        </div>
      )}
      {snap.systemQty > 0.001 && (snap.needsVerification || (stock.physical_stock_counted_at == null && physQty <= 0.001)) && (
        <div className="mt-3 rounded-xl bg-warning-bg p-3 text-sm text-warning">Physical count not done yet — verify warehouse qty before trusting system stock.</div>
      )}
      <div className="mt-2">
        {isOwner && (
          <>
            <SummaryLine label="Opening stock" value={qtyText(snap.openingQty, unit)} />
            <SummaryLine label="Purchased (verified)" value={qtyText(snap.purchasedQty, unit)} tone="text-info" />
            <SummaryLine label="Physical count" value={physQty > 0.001 ? qtyText(physQty, unit) : '—'} sub={upd ? (by ? `By ${by} · ${timeAgo(upd)}` : timeAgo(upd)) : undefined} />
            <SummaryLine label="Difference" value={hasPhysical ? `${diff > 0 ? '+' : ''}${qtyText(diff, unit)}` : '—'} tone={hasPhysical ? diffTone : undefined} emphasized={hasPhysical && Math.abs(diff) > 0.001} sub={hasPhysical ? undefined : 'Do a physical count to compare'} />
          </>
        )}
        {!isOwner && !isStaff && <SummaryLine label="Physical count" value={physQty > 0.001 ? qtyText(physQty, unit) : '—'} />}
        {isStaff && hasPhysical && <SummaryLine label="Difference" value={`${diff > 0 ? '+' : ''}${qtyText(diff, unit)}`} tone={diffTone} />}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2 rounded-xl bg-surface2 px-3 py-2 text-sm">
        <AlertTriangle className="size-4 text-warning" />
        <span className="text-muted">Reorder level:</span>
        <span data-testid="item-reorder-level" className="font-bold text-text">{snap.reorderLevel > 0.0001 ? `${qtyText(snap.reorderLevel, unit)} ${snap.unitLabel}` : 'Not set'}</span>
        <LinkBtn onClick={() => setReorderOpen(true)}>{snap.reorderLevel > 0.0001 ? 'Edit' : 'Set'}</LinkBtn>
      </div>
      {(pendingQty > 0.001 || snap.hasPendingIncoming) && (
        <div className="mt-3 rounded-xl border border-border p-3">
          <div className="flex items-center gap-2"><Truck className="size-5 text-warning" /><span className="flex-1 text-sm font-bold text-text">Pending · {qtyText(pendingQty, unit)} {snap.unitLabel}</span>
            <LinkBtn onClick={() => void navigate(isStaff ? '/staff/receive' : '/purchase?filter=pending_delivery')}>{isStaff ? 'Receive' : 'Purchases'}</LinkBtn></div>
          <p className="text-xs text-muted">{snap.hasPendingIncoming && snap.pendingIncomingDays != null && snap.pendingIncomingDays > 0 ? `On truck · not in warehouse until verified · ${snap.pendingIncomingDays} d` : 'On truck · not committed to system stock yet'}</p>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {snap.reorderLevel > 0.0001 && <Pill>Reorder at {qtyText(snap.reorderLevel, unit)} {snap.unitLabel}</Pill>}
        {snap.hasPendingIncoming && <Pill>{snap.pendingIncomingDays != null && snap.pendingIncomingDays > 0 ? `Incoming pending • ${snap.pendingIncomingDays} d` : 'Incoming pending'}</Pill>}
        {snap.needsVerification && <Pill>Verification needed</Pill>}
        {upd && <Pill>{by ? `Updated ${timeAgo(upd)} • ${by}` : `Updated ${timeAgo(upd)}`}</Pill>}
      </div>
      <ReorderSheet open={reorderOpen} bid={bid} itemId={itemId} current={snap.reorderLevel} onClose={() => setReorderOpen(false)} onSaved={onChanged} />
    </Section>
  )
}

/* ---------------- Overview: verification log + analytics ---------------- */
function VerificationLog({ bid, itemId, stock, onChanged }: { bid: string; itemId: string; stock: Obj; onChanged: () => void }) {
  const canVerify = useHasOwnerDashboard()
  const needsAudit = stock.physical_stock_counted_at != null || stock.needs_verification === true
  const audit = useQuery({ queryKey: ['stock', bid, 'item-audit', itemId], enabled: needsAudit, queryFn: () => fetchItemAudit(bid, itemId), retry: false })
  const [busy, setBusy] = useState(false)
  const countedAt = stock.physical_stock_counted_at ? new Date(String(stock.physical_stock_counted_at)) : null
  const diff = num(stock.physical_stock_difference_qty)
  const rows = needsAudit ? audit.data ?? [] : []
  if (!countedAt && rows.length === 0) return null
  const showVerify = canVerify && countedAt && Math.abs(diff) > 0.001
  const verify = async () => {
    setBusy(true)
    try {
      await patchStockItemWithRetry(bid, itemId, { newQty: num(stock.physical_stock_qty), adjustmentType: 'verification', reason: 'Physical count', version: stockVersionOf(stock), idempotencyKey: crypto.randomUUID() })
      onChanged(); void audit.refetch(); toast.success('Physical count verified')
    } catch (e) { toast.error(e instanceof StaleStockConflict ? STALE_STOCK_MESSAGE : errMsg(e)) } finally { setBusy(false) }
  }
  const kv = (k: string, v: string) => <div className="flex justify-between py-0.5 text-sm"><span className="text-muted">{k}</span><span className="font-semibold text-text">{v}</span></div>
  return (
    <Section title="Verification log" testid="item-verify-log" action={showVerify ? <Button small loading={busy} icon={<ClipboardCheck className="size-4" />} onClick={() => void verify()}>Verify</Button> : undefined}>
      {countedAt && kv('Last counted', dmyHm.format(countedAt).replace(',', ' •'))}
      {countedAt && str(stock.physical_stock_counted_by) && kv('Counted by', str(stock.physical_stock_counted_by))}
      {rows.length > 0 && (
        <div className="mt-2">
          <p className="pb-1 text-xs font-bold uppercase text-muted">Recent adjustments</p>
          {rows.slice(0, 3).map((a, i) => {
            const at = a.updated_at ? new Date(String(a.updated_at)) : null
            const who = str(a.updated_by_name)
            return (
              <div key={i} data-testid="item-audit-row" className="flex items-center justify-between gap-2 py-1 text-sm">
                <span className="min-w-0 truncate text-body">{[stockAdjustmentTypeLabel(a.adjustment_type), who, at && !Number.isNaN(at.getTime()) ? dmHm.format(at).replace(',', ' •') : ''].filter(Boolean).join(' • ')}</span>
                <span className="shrink-0 font-semibold text-text">{fmtQ(num(a.old_qty))} → {fmtQ(num(a.new_qty))}</span>
              </div>
            )
          })}
        </div>
      )}
    </Section>
  )
}
function Analytics({ bid, itemId, stock }: { bid: string; itemId: string; stock: Obj }) {
  const intel = useQuery({ queryKey: ['stock', bid, 'item-intel', itemId], queryFn: () => fetchItemIntelligence(bid, itemId), retry: 1 })
  if (intel.isError && !intel.data) return <Section title="Item analytics"><Retry title="Could not load movement intelligence" onRetry={() => void intel.refetch()} /></Section>
  const a = analyticsView(stock, intel.data ?? {})
  if (a.empty) return <Section title="Item analytics" testid="item-analytics"><p className="text-sm text-muted">No data yet — analytics will appear after first purchase.</p></Section>
  return (
    <Section title="Item analytics" testid="item-analytics">
      <div className="flex flex-wrap gap-2">
        <Pill>Current {formatStockQtyNumber(a.current)} {a.unitLabel}</Pill>
        {a.openingUnset && <Pill>Opening stock not set</Pill>}
        {a.purchased > 0 && <Pill>Purchased (period) {formatStockQtyNumber(a.purchased)}</Pill>}
        {a.usage > 0 && <Pill>Moved/used (period) {formatStockQtyNumber(a.usage)}</Pill>}
        {a.daily > 0 && <Pill>Avg/day {formatStockQtyNumber(a.daily)}</Pill>}
        {a.needsVerify && <Pill>Verification needed</Pill>}
      </div>
      <p data-testid="item-reorder-hint" className="mt-3 text-sm font-semibold text-text">{a.hint}</p>
      <p className="text-xs text-muted">Reorder hint uses the last 30 days movement as a baseline. It is advisory only.</p>
    </Section>
  )
}

/* ---------------- Purchases tab ---------------- */
function useItemPurchases(bid: string, itemId: string) {
  return useQuery({ queryKey: ['stock', bid, 'item-purchases', itemId], queryFn: () => fetchItemPurchases(bid, itemId), retry: 1 })
}
function LedgerSection({ itemId, activity, loading, error, onRetry, stock }: { itemId: string; activity: Obj; loading: boolean; error: boolean; onRetry: () => void; stock: Obj }) {
  const navigate = useNavigate()
  const upd = useStockUpdateUi((s) => s.open)
  const isStaff = useIsStaff()
  const [range, setRange] = useState<LedgerRange>('30d')
  const [kind, setKind] = useState<LedgerKind>('All')
  const [first, setFirst] = useState(false)
  const raw = Array.isArray(activity.activity) ? (activity.activity as Obj[]) : []
  const itemObj = activity.item && typeof activity.item === 'object' ? (activity.item as Obj) : {}
  const unit = str(itemObj.stock_unit ?? itemObj.unit).toUpperCase() || '—'
  const filtered = applyLedgerFilters(raw, range, kind)
  const take = filtered.slice(0, 25)
  let body: ReactNode
  if (loading) body = <SkeletonList rows={3} />
  else if (error) body = <Retry title="Could not load ledger" onRetry={onRetry} />
  else if (filtered.length === 0) {
    const sys = num(stock.current_stock)
    body = range === 'All' ? (
      <EmptyState title="No ledger entries" message="Purchases, adjustments, and stock moves will show here." action={<Button variant="secondary" onClick={() => void navigate(`/catalog/item/${itemId}/ledger`)}>Full statement</Button>} />
    ) : sys <= 0.001 ? (
      <EmptyState title="No ledger entries in this range" message="Try a wider date range to see older movements." action={<Button variant="secondary" onClick={() => setRange('All')}>View all time</Button>} />
    ) : (
      <EmptyState title="No moves in this range" message="System stock is positive but nothing moved in this range. Try a wider range or update the physical count."
        action={<div className="flex flex-wrap justify-center gap-2"><Button variant="secondary" onClick={() => setRange('All')}>View all time</Button><Button variant="secondary" onClick={() => upd({ item: { ...stock, id: itemId }, mode: 'physical', allowSystem: !isStaff })}>Update physical count</Button></div>} />
    )
  } else {
    body = (
      <div className="flex flex-col divide-y divide-border">
        {take.map((e, i) => {
          const v = ledgerRowView(e, unit)
          const open = i === 0 && first
          return (
            <div key={i} data-testid="item-ledger-row" className="py-2">
              <button type="button" className="w-full text-left" onClick={i === 0 ? () => setFirst((x) => !x) : undefined}>
                <span className="flex items-center gap-2"><span className="flex-1 text-sm font-bold text-text">{v.title}</span><span className={clsx('text-sm font-extrabold', v.danger ? 'text-error' : 'text-primary')}>{v.delta}</span></span>
                <span className="block text-xs text-muted">{v.meta}</span>
              </button>
              {open && (
                <div className="pt-1 text-xs text-body">
                  {v.supplierLine && <p>{v.supplierLine}</p>}
                  {v.notes && <p>{v.notes}</p>}
                  {v.purchaseId && <Button small variant="secondary" onClick={() => void navigate(`/purchase/detail/${v.purchaseId}`)}>Open purchase</Button>}
                </div>
              )}
            </div>
          )
        })}
        {filtered.length > take.length && <p className="pt-2 text-xs text-muted">Showing {take.length} of {filtered.length}. Use “Full statement” for all rows.</p>}
      </div>
    )
  }
  return (
    <Section title="Item ledger & movement" testid="item-ledger" action={<LinkBtn onClick={() => void navigate(`/catalog/item/${itemId}/ledger`)}>Full statement</LinkBtn>}>
      <div className="mb-2 flex flex-wrap gap-2"><Seg label="Range" value={range} options={LEDGER_RANGES} onPick={setRange} /><Seg label="Type" value={kind} options={LEDGER_KINDS} onPick={setKind} /></div>
      {body}
    </Section>
  )
}
function PurchaseHistory({ itemId, name, hideFinancials, q }: { itemId: string; name: string; hideFinancials: boolean; q: ReturnType<typeof useItemPurchases> }) {
  const navigate = useNavigate()
  const [range, setRange] = useState<PurchaseRange>('30d')
  const rows = useMemo(() => itemTradeHistoryRows(q.data ?? [], itemId, name), [q.data, itemId, name])
  const filtered = applyPurchaseRange(rows, range)
  const take = filtered.slice(0, 12)
  let body: ReactNode
  if (q.isLoading) body = <SkeletonList rows={3} />
  else if (q.isError) body = <Retry title="Could not load purchase history" onRetry={() => void q.refetch()} />
  else if (filtered.length === 0) {
    const canWiden = range !== 'All'
    body = <EmptyState title="No purchases in this range" message={canWiden ? 'Try a wider date range or open full history.' : 'This item has no purchase lines yet.'}
      action={<Button variant="secondary" onClick={() => (canWiden ? setRange('All') : void navigate('/purchase/new'))}>{canWiden ? 'Show all time' : 'New purchase'}</Button>} />
  } else {
    const totals = itemTradeHistoryTotalsLine(filtered)
    const committed = itemTradeHistoryCommittedTotalsLine(filtered)
    body = (
      <>
        {totals && (
          <div className="mb-2 rounded-xl bg-surface2 px-3 py-2" data-testid="item-purchase-totals">
            <p className="text-sm font-bold text-text">{filtered.length} bill(s) · Bought {totals}</p>
            <p className="text-xs text-muted">{committed ? `In system stock (committed): ${committed} · compare to System chip above` : 'Not in system stock yet — verify delivery to update SYS'}</p>
          </div>
        )}
        <div className="flex flex-col gap-2">
          {take.map((r, i) => (
            <button key={`${r.purchaseId}-${i}`} type="button" data-testid="item-purchase-card" onClick={() => void navigate(`/purchase/detail/${r.purchaseId}`)} className="flex items-start gap-3 rounded-xl border border-border p-3 text-left hover:bg-surface2">
              {r.committed ? <PackagePlus className="mt-0.5 size-4 text-success" aria-label="Committed to system stock" /> : r.deliveryStatus !== 'cancelled' ? <Truck className="mt-0.5 size-4 text-warning" /> : <span className="size-4" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-text">{r.supplierName.trim() ? r.supplierName : 'Supplier'}</span>
                <span className="block text-xs text-muted">{dmy.format(r.purchaseDate)}</span>
                <span className="block text-xs text-muted">{[r.humanId.trim(), r.brokerName?.trim()].filter(Boolean).join('  •  ')}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-sm font-bold text-text">{qtyText(r.line.qty, r.line.unit)} {r.line.unit.toUpperCase()}</span>
                {!hideFinancials && <><span className="block text-xs text-muted">₹{formatStockQtyNumber(r.rate)}/{r.rateDim}</span><span className="block text-sm font-bold text-text">{money.format(r.lineTotal)}</span></>}
              </span>
            </button>
          ))}
        </div>
        {filtered.length > take.length && <p className="pt-2 text-xs text-muted">Showing {take.length} of {filtered.length}. Use “Open” for the full list.</p>}
      </>
    )
  }
  return (
    <Section title="Purchase history" testid="item-purchases" action={<LinkBtn onClick={() => void navigate(`/catalog/item/${itemId}/purchase-history`)}>Open</LinkBtn>}>
      <Chips items={PURCHASE_RANGES} value={range} onPick={setRange} />
      {body}
    </Section>
  )
}
function SupplierIntel({ itemId, name, hideFinancials, q }: { itemId: string; name: string; hideFinancials: boolean; q: ReturnType<typeof useItemPurchases> }) {
  const navigate = useNavigate()
  const rows = useMemo(() => itemTradeHistoryRows(q.data ?? [], itemId, name), [q.data, itemId, name])
  const list = useMemo(() => aggregateSuppliers(rows), [rows])
  const cheapest = hideFinancials ? null : [...list].filter((s) => s.avgRate != null).sort((a, b) => a.avgRate! - b.avgRate!)[0] ?? null
  let body: ReactNode
  if (q.isLoading) body = <SkeletonList rows={2} />
  else if (q.isError) body = <Retry title="Could not load supplier intelligence" onRetry={() => void q.refetch()} />
  else if (rows.length === 0) body = <EmptyState title="No purchases recorded yet" message="Supplier averages appear after this item is bought at least once." action={<Button variant="secondary" onClick={() => void navigate('/purchase/new')}>New purchase</Button>} />
  else body = (
    <div className="flex flex-col gap-3">
      {cheapest && <div className="rounded-xl bg-success-bg p-3" data-testid="item-cheapest"><p className="text-xs font-bold uppercase text-success">Cheapest supplier (avg rate)</p><p className="text-sm font-bold text-text">{cheapest.name} • ₹{cheapest.avgRate!.toFixed(0)}</p></div>}
      {list.slice(0, 5).map((s) => (
        <div key={s.name} data-testid="item-supplier-row">
          <div className="flex items-center gap-2"><span className="flex-1 truncate text-sm font-bold text-text">{s.name}</span><span className="text-xs text-muted">{s.lastPurchaseAt ? dmy.format(s.lastPurchaseAt) : '—'}</span></div>
          <div className="mt-1 flex flex-wrap gap-2">
            <Pill>{s.purchaseCount} bills</Pill><Pill>Qty {formatStockQtyNumber(s.totalQty)}</Pill>
            {!hideFinancials && s.avgRate != null && <Pill>Avg ₹{s.avgRate.toFixed(0)}</Pill>}
            {!hideFinancials && s.latestRate != null && <Pill>Latest ₹{s.latestRate.toFixed(0)}</Pill>}
          </div>
        </div>
      ))}
    </div>
  )
  return <Section title="Supplier intelligence" testid="item-suppliers">{body}</Section>
}

/* ---------------- Activity tab ---------------- */
function HistoryPanel({ bid, itemId }: { bid: string; itemId: string }) {
  const [filter, setFilter] = useState<HistoryFilter>('All time')
  const audit = useQuery({ queryKey: ['stock', bid, 'item-audit', itemId], queryFn: () => fetchItemAudit(bid, itemId), retry: false })
  const phys = useQuery({ queryKey: ['stock', bid, 'item-physical', itemId], queryFn: () => fetchItemPhysicalCounts(bid, itemId), retry: false })
  const { all, filtered } = historyRows(audit.data ?? [], phys.data ?? [], filter)
  const partial = audit.isError || phys.isError
  const retry = () => { void audit.refetch(); void phys.refetch() }
  let body: ReactNode
  if (audit.isLoading && phys.isLoading) body = <SkeletonList rows={4} />
  else if (audit.isError && phys.isError) body = <Retry title="Could not load stock history" onRetry={retry} />
  else if (filtered.length === 0 && !partial) body = <EmptyState title={all.length === 0 ? 'No stock changes recorded' : 'No changes in this date range'} message={all.length === 0 ? 'Physical remaining and system updates will appear here' : 'Try All time or Physical filter'} action={filter !== 'All time' ? <Button variant="secondary" onClick={() => setFilter('All time')}>Show all time</Button> : undefined} />
  else body = (
    <div>
      {partial && <div className="mb-2 flex items-center gap-2 rounded-lg bg-warning-bg px-3 py-2 text-sm text-warning"><span className="flex-1">Some history failed to load — showing what we have.</span><LinkBtn onClick={retry}>Retry</LinkBtn></div>}
      <ul className="divide-y divide-border">
        {filtered.map((r, i) => {
          const v = historyRowView(r)
          return (
            <li key={i} data-testid="item-history-row" className="flex items-center gap-3 px-1 py-2">
              <span className={clsx('h-9 w-1 rounded-full', v.tone === 'teal' ? 'bg-[#0f766e]' : v.tone === 'success' ? 'bg-success' : v.tone === 'error' ? 'bg-error' : 'bg-muted')} />
              <span className="min-w-0 flex-1"><span className="block text-sm font-bold text-text">{v.title}</span><span className="block text-xs text-muted">{v.sub}</span></span>
              <span className="shrink-0 text-xs text-muted">{v.time}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
  return <div><Chips items={HISTORY_FILTERS} value={filter} onPick={setFilter} />{body}</div>
}
function Timeline({ itemId, activity, loading, error, onRetry }: { itemId: string; activity: Obj; loading: boolean; error: boolean; onRetry: () => void }) {
  const navigate = useNavigate()
  const warehouse = useSession((s) => s.business?.name ?? '')
  const [kind, setKind] = useState<TimelineKind>('All')
  const [text, setText] = useState('')
  const [limit, setLimit] = useState(12)
  const q = text.trim().toLowerCase()
  const raw = Array.isArray(activity.activity) ? (activity.activity as Obj[]) : []
  const all = raw.filter((r) => timelineMatches(r, kind, q))
  const rows = all.slice(0, limit)
  const filtersActive = q !== '' || kind !== 'All'
  let body: ReactNode
  if (loading) body = <SkeletonList rows={3} />
  else if (error) body = <Retry title="Could not load timeline" onRetry={onRetry} />
  else if (all.length === 0) body = <EmptyState title={filtersActive ? 'No movements match' : 'No activity yet'} message={filtersActive ? 'Clear search or kind filters to see all movements.' : 'Purchases, adjustments, and stock moves will show here.'}
    action={<Button variant="secondary" onClick={() => { if (filtersActive) { setText(''); setKind('All'); setLimit(12) } else void navigate(`/catalog/item/${itemId}/timeline`) }}>{filtersActive ? 'Clear filters' : 'Full timeline'}</Button>} />
  else body = (
    <div>
      <ul className="divide-y divide-border">
        {rows.map((r, i) => {
          const raw2 = r.created_at ?? r.occurred_at
          const at = raw2 ? new Date(String(raw2)) : null
          return (
            <li key={i} data-testid="item-timeline-row" className="py-2">
              <p className="text-sm font-bold text-text">{str(r.title) || timelineFallbackTitle(r)}</p>
              <p className="text-xs text-muted">{[str(r.actor_name), at && !Number.isNaN(at.getTime()) ? dmHm.format(at).replace(',', ' •') : '—'].filter(Boolean).join(' · ')}</p>
            </li>
          )
        })}
      </ul>
      {all.length > limit && <LinkBtn onClick={() => setLimit((l) => l + 12)}>{`Load more (${all.length - limit} left)`}</LinkBtn>}
    </div>
  )
  return (
    <Section title="Timeline" testid="item-timeline" action={<LinkBtn onClick={() => void navigate(`/catalog/item/${itemId}/timeline`)}>Full timeline</LinkBtn>}>
      {warehouse && <p className="pb-2 text-xs text-muted">Warehouse: {warehouse}</p>}
      <div className="mb-2 flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3"><Search className="size-4 text-muted" /><input aria-label="Search movements" placeholder="Search movements…" value={text} onChange={(e) => setText(e.target.value)} className="min-w-0 flex-1 bg-transparent text-sm text-text placeholder:text-muted focus:outline-none" /></div>
      <Chips items={TIMELINE_KINDS} value={kind} onPick={(k) => { setKind(k); setLimit(12) }} />
      {body}
    </Section>
  )
}

/* ---------------- page ---------------- */
export default function ItemDetailPage() {
  const { itemId = '' } = useParams()
  const bid = useBusinessId()
  const isStaff = useIsStaff()
  const isOwner = useHasOwnerDashboard()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const tabs = itemDetailTabsForRole(isStaff)
  const tabParam = params.get('tab')
  const [tab, setTab] = useState(() => itemDetailInitialTabIndex(tabParam, isStaff))
  useEffect(() => { setTab(itemDetailInitialTabIndex(tabParam, isStaff)) }, [tabParam, isStaff])
  const [more, setMore] = useState(false)
  const openUpdate = useStockUpdateUi((s) => s.open)
  const updateReq = useStockUpdateUi((s) => s.req)
  const closeUpdate = useStockUpdateUi((s) => s.close)
  const opening = useStockUpdateUi((s) => s.opening)
  const openOpening = useStockUpdateUi((s) => s.openOpening)

  const bundle = useQuery({ queryKey: ['stock', bid, 'item-bundle', itemId], enabled: !!bid && !!itemId, queryFn: ({ signal }) => fetchItemBundle(bid, itemId, signal), retry: 1 })
  const bundleActivity = bundle.data?.activity ?? {}
  const needActivity = !!bid && !!itemId && bundle.isSuccess && Object.keys(bundleActivity).length === 0
  const activityQ = useQuery({ queryKey: ['stock', bid, 'item-activity', itemId], enabled: needActivity, queryFn: () => fetchItemActivity(bid, itemId), retry: 1 })
  const purchasesQ = useItemPurchases(bid, itemId)
  const catalog = bundle.data?.catalog ?? {}
  const stock = bundle.data?.stock ?? {}
  const activity = Object.keys(bundleActivity).length ? bundleActivity : activityQ.data ?? {}
  const activityLoading = bundle.isLoading || (needActivity && activityQ.isLoading)
  const activityError = needActivity && activityQ.isError
  const hasData = Object.keys(catalog).length > 0 || Object.keys(stock).length > 0
  const refresh = () => { invalidateStockSurfaces(qc, bid); void qc.invalidateQueries({ queryKey: ['stock', bid] }) }

  if (!hasData && bundle.isLoading) return <div className="mx-auto w-full max-w-3xl" data-testid="item-detail-loading"><Skeleton className="mb-3 h-12 w-2/3" /><SkeletonList rows={5} /></div>
  if (!hasData && bundle.isError) return <ErrorState message="Could not load item. Check your connection, then retry." onRetry={() => void bundle.refetch()} />

  const name = str(catalog.name) || str(catalog.item_code) || 'Item'
  const cat = str(stock.category_name ?? catalog.category_name)
  const sub = str(stock.subcategory_name ?? catalog.type_name)
  const categoryLabel = [cat, sub].filter(Boolean).join(' · ')
  const snap = Object.keys(stock).length ? snapshotFromStock(stock) : null
  const status = snap ? snapshotStatus(snap) : null
  const item: Obj = Object.keys(stock).length ? { ...stock, id: itemId } : { id: itemId, name }
  const actions: { label: string; desk?: boolean; icon: ReactNode; run: () => void }[] = [
    { label: 'Physical count', desk: true, icon: <ClipboardCheck className="size-4" />, run: () => openUpdate({ item, mode: 'physical', allowSystem: !isStaff }) },
    { label: 'System stock', desk: true, icon: <Cpu className="size-4" />, run: () => openUpdate({ item, mode: 'system', allowSystem: !isStaff }) },
    { label: 'Add qty', desk: true, icon: <ShoppingCart className="size-4" />, run: () => useQuickPurchase.getState().open(item) },
    { label: 'Ledger', icon: <ReceiptText className="size-4" />, run: () => void navigate(`/catalog/item/${itemId}/ledger`) },
    ...(!isStaff ? [{ label: 'Create purchase', icon: <Plus className="size-4" />, run: () => void navigate(purchaseLink([itemId])) }] : []),
    ...(isOwner ? [{ label: 'Print barcode', icon: <QrCode className="size-4" />, run: () => void navigate(`/barcode/print/${encodeURIComponent(itemId)}`) }] : []),
    ...(!isStaff ? [{ label: 'Export PDF', icon: <FileText className="size-4" />, run: () => toast.info(NOT_MIGRATED) }] : []),
    { label: 'History', icon: <History className="size-4" />, run: () => void navigate(`/catalog/item/${itemId}?tab=activity&name=${encodeURIComponent(name)}`) },
  ]
  const active = tabs[Math.min(tab, tabs.length - 1)]!.id
  const moreItems: [string, () => void][] = [
    ['Ledger & statement', () => void navigate(`/catalog/item/${itemId}/ledger`)],
    ['Purchase history', () => void navigate(`/catalog/item/${itemId}/purchase-history`)],
    ['Activity', () => void navigate(`/catalog/item/${itemId}?tab=activity`)],
    ['Copy item name', () => { void navigator.clipboard?.writeText(name); toast.info('Copied') }],
  ]
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 pb-24 lg:pb-6" data-testid="item-detail">
      <header className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Back" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={() => void navigate(-1)}><ArrowLeft className="size-5" strokeWidth={1.75} /></button>
          <p className="min-w-0 flex-1 truncate text-sm text-muted">{categoryLabel ?? 'Item'}</p>
          <LinkBtn onClick={() => void navigate(`/catalog/item/${itemId}/edit`)}>Edit</LinkBtn>
          <button type="button" aria-label="Refresh" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={refresh}><RefreshCw className="size-5" strokeWidth={1.75} /></button>
          <button type="button" aria-label="More" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={() => setMore(true)}><MoreVertical className="size-5" strokeWidth={1.75} /></button>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1">
          <h1 data-testid="item-detail-title" className="min-w-0 break-words text-lg leading-tight font-extrabold text-text tablet:text-xl">{name}</h1>
          {status && <span data-testid="item-status-chip" className={clsx('shrink-0 rounded-full border border-current px-2 py-0.5 text-[11px] font-extrabold', TONE_TEXT[STATUS_TONE[status]])}>{STATUS_CHIP[status]}</span>}
        </div>
      </header>

      <StockSummary bid={bid} itemId={itemId} stock={stock} onChanged={refresh} />
      {!isStaff && (
        <div className="flex flex-wrap gap-2" data-testid="item-quick-actions">
          {actions.map((a) => <button key={a.label} type="button" onClick={a.run} className={clsx("min-h-11 items-center gap-1.5 rounded-full border border-border bg-primary-soft px-3.5 text-sm font-semibold text-primary", a.desk ? "hidden lg:inline-flex" : "inline-flex")}>{a.icon}{a.label}</button>)}
        </div>
      )}
      <div role="tablist" className="flex gap-1 border-b border-border">
        {tabs.map((t, i) => <button key={t.id} role="tab" type="button" data-testid={`item-tab-${t.id}`} aria-selected={tab === i} onClick={() => setTab(i)} className={clsx('min-h-11 flex-1 border-b-2 px-3 text-sm font-bold', tab === i ? 'border-primary text-primary' : 'border-transparent text-muted')}>{t.label}</button>)}
      </div>
      {active === 'overview' && (
        <div className="flex flex-col gap-3">
          <VerificationLog bid={bid} itemId={itemId} stock={stock} onChanged={refresh} />
          {!isStaff && <Analytics bid={bid} itemId={itemId} stock={stock} />}
        </div>
      )}
      {active === 'purchases' && (
        <div className="flex flex-col gap-3">
          <LedgerSection itemId={itemId} activity={activity} loading={activityLoading} error={activityError} onRetry={() => void activityQ.refetch()} stock={stock} />
          <PurchaseHistory itemId={itemId} name={name} hideFinancials={isStaff} q={purchasesQ} />
          <SupplierIntel itemId={itemId} name={name} hideFinancials={isStaff} q={purchasesQ} />
        </div>
      )}
      {active === 'activity' && (
        <div className="flex flex-col gap-3">
          <Section title="Stock change history" testid="item-stock-history" action={<LinkBtn onClick={() => void navigate(`/catalog/item/${itemId}/ledger`)}>Export</LinkBtn>}><HistoryPanel bid={bid} itemId={itemId} /></Section>
          <Timeline itemId={itemId} activity={activity} loading={activityLoading} error={activityError} onRetry={() => void activityQ.refetch()} />
        </div>
      )}
      <div className="fixed inset-x-0 bottom-[var(--nav-h,0px)] z-10 flex gap-2 border-t border-border bg-card p-3 tablet:bottom-0 lg:hidden" data-testid="item-sticky-actions">
        <Button block small className="whitespace-nowrap" onClick={() => openUpdate({ item, mode: "physical", allowSystem: !isStaff })}>Physical</Button>
        <Button block small variant="secondary" className="whitespace-nowrap" onClick={() => openUpdate({ item, mode: "system", allowSystem: !isStaff })}>System</Button>
        {!isStaff && <Button block small variant="secondary" className="whitespace-nowrap" onClick={() => useQuickPurchase.getState().open(item)}>Add qty</Button>}
      </div>
      <Sheet open={more} onClose={() => setMore(false)} title={name}>
        <div className="flex flex-col pb-2">
          {moreItems.map(([l, f]) => <button key={l} type="button" className="min-h-12 rounded-xl px-3 text-left text-base hover:bg-surface2" onClick={() => { setMore(false); f() }}>{l}</button>)}
        </div>
      </Sheet>
      <StockUpdateSheet req={updateReq} onClose={closeUpdate} />
      <QuickPurchaseHost />
      <OpeningStockSheet item={opening} onClose={() => openOpening(null)} onSaved={refresh} />
    </div>
  )
}
