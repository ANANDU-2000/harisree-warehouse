/** One bill, on its own page and in the right side of the desktop list: progress, the next step, items, money. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import {
  ArrowLeft, Check, CheckCircle2, CircleCheck, ChevronDown, ClipboardCheck, ClipboardList, FileText, Hourglass, MoreVertical, NotebookPen, Package,
  Pencil, Play, Printer, RotateCcw, Share2, ShieldCheck, ShoppingCart, Trash2, TriangleAlert, Truck, Wallet, type LucideIcon,
} from '@/ui/icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import { hasHistory } from '@/shell/titleHooks'
import { ApiError } from '@/api/client'
import { useBusinessId, useIsStaff, usePermission, useSession } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, confirm, SkeletonList, StatStrip, StatusBadge, useBreakpoint } from '@/ui'
import { toast } from '@/ui/Toast'
import {
  addPurchasePayment, deleteTradePurchase, dispatchPurchase, getTradePurchase, listPurchaseDamageReports, patchDamageReportStatus, patchPurchasePayment, revertPurchaseDelivery,
  type Row,
} from './api'
import { DamageReportSheet, DispatchSheet, MarkPaidSheet } from './components/DetailSheets'
import {
  buildAgg, deleteWarning, dueBadge, effectiveLineProfit, formatStockQtyNumber, formatSummaryWeight, inr, lineInclusive, lineRateLabels,
  unitClassificationHint, type DetailAgg,
} from './domain/detailDisplay'
import { formatLineQtyWeight, purchasePackSummary } from './domain/packDisplay'
import { deliveryOf, isDeliveryCommitted, parseTradePurchase, statusOf, type TradePurchase } from './domain/tradePurchase'
import { WhatsAppCard } from './WhatsAppCard'
import { invalidatePurchases, purchaseKeys } from './queries'

class PurchaseUnavailableError extends Error {
  constructor(message = 'This purchase was deleted.') { super(message) }
}

/** tradePurchaseDetailProvider */
export function usePurchaseDetail(id: string) {
  const bid = useBusinessId()
  return useQuery({
    queryKey: purchaseKeys.detail(bid, id),
    enabled: !!bid && !!id,
    retry: (n, e) => !(e instanceof PurchaseUnavailableError) && n < 2,
    queryFn: async ({ signal }) => {
      try {
        const p = parseTradePurchase(await getTradePurchase(bid, id, signal))
        if (statusOf(p) === 'deleted' || p.storedStatus === 'deleted') throw new PurchaseUnavailableError()
        return p
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) throw new PurchaseUnavailableError()
        throw e
      }
    },
  })
}

function useRoleFlags() {
  const role = useSession((s) => (s.business?.role ?? '').toLowerCase())
  const superAdmin = useSession((s) => !!s.profile?.is_super_admin)
  return { ownerOrManager: superAdmin || ['owner', 'manager', 'admin'].includes(role), staff: role === 'staff' }
}

const fmtDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const fmtDateTime = (d: Date) =>
  `${fmtDate(d)} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`

function BackBar({ title, onBack, actions }: { title: string; onBack: () => void; actions?: ReactNode }) {
  return (
    <header className="flex items-center justify-end gap-1">
      <button type="button" aria-label="Back" onClick={onBack} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-surface2 tablet:hidden"><ArrowLeft className="size-5" /></button>
      <h1 className="min-w-0 flex-1 truncate text-lg font-bold text-text tablet:sr-only">{title}</h1>
      {actions}
    </header>
  )
}

export function PurchaseDetailView({ purchaseId, seed, embedded = false }: { purchaseId: string; seed?: TradePurchase | null; embedded?: boolean }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const bid = useBusinessId()
  const isStaffShell = useIsStaff()
  const hideFinancials = isStaffShell
  const q = usePurchaseDetail(purchaseId)
  const backRoute = isStaffShell ? '/staff/purchase-history' : '/purchase'
  const back = () => (hasHistory() && !embedded ? void navigate(-1) : void navigate(backRoute))
  const seedOk = !!seed && seed.id === purchaseId
  const [slow, setSlow] = useState(false)
  const handled = useRef(false)

  // _syncDetailLoadUi: skeleton → slow-load banner after 600 ms
  const loadingNoSeed = q.isPending && !seedOk
  useEffect(() => {
    if (!loadingNoSeed) { setSlow(false); return }
    const t = setTimeout(() => setSlow(true), 600)
    return () => clearTimeout(t)
  }, [loadingNoSeed])

  // _handlePurchaseUnavailable
  useEffect(() => {
    if (!(q.error instanceof PurchaseUnavailableError) || handled.current) return
    handled.current = true
    void invalidatePurchases(qc, bid)
    toast.info(q.error.message)
    void navigate(backRoute)
  }, [q.error, qc, bid, navigate, backRoute])

  const p = q.data ?? (seedOk ? seed : null)
  if (!p) {
    const bar = !embedded && <BackBar title="Purchase" onBack={back} />
    if (q.error instanceof PurchaseUnavailableError) {
      return <div>{bar}<ErrorCard title="Purchase unavailable" message={q.error.message} retryLabel="Back" onRetry={() => void navigate(backRoute)} /></div>
    }
    if (q.isError) {
      return <div>{bar}<ErrorCard title="Could not load purchase" message={friendlyApiError(q.error)} onRetry={() => void q.refetch()} /></div>
    }
    return (
      <div>
        {bar}
        {slow ? (
          <div>
            <div className="flex items-start gap-2 rounded-xl border border-border bg-card p-3">
              <Hourglass className="mt-0.5 size-5 shrink-0 text-body" aria-hidden />
              <p className="flex-1 font-bold text-text">Still loading this purchase — weak signal or large bill. You can wait or tap Retry.</p>
              <button type="button" className="font-bold text-primary" onClick={() => { setSlow(false); void q.refetch() }}>Retry</button>
            </div>
            <div className="grid place-items-center gap-4 py-16">
              <span className="size-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
              <p className="font-bold text-muted">Fetching latest lines…</p>
            </div>
          </div>
        ) : <SkeletonList rows={5} />}
      </div>
    )
  }
  return <LoadedPurchase p={p} showRefreshBanner={!q.data} embedded={embedded} hideFinancials={hideFinancials} onBack={back} backRoute={backRoute} />
}

function ErrorCard({ title, message, onRetry, retryLabel = 'Retry' }: { title: string; message?: string; onRetry: () => void; retryLabel?: string }) {
  return (
    <div className="m-3 rounded-lg border border-border bg-card p-5 text-center" role="alert">
      <TriangleAlert className="mx-auto size-8 text-error" aria-hidden />
      <p className="mt-2 text-lg font-bold">{title}</p>
      {message && <p className="mt-1 text-body">{message}</p>}
      <Button className="mt-4" onClick={onRetry}>{retryLabel}</Button>
    </div>
  )
}

interface MenuEntry { label: string; Icon: LucideIcon; run: () => void; danger?: boolean }
function MoreMenu({ items }: { items: MenuEntry[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  if (!items.length) return null
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="grid size-11 place-items-center rounded-full hover:bg-surface2"><MoreVertical className="size-5" /></button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-56 rounded-2xl border border-border bg-card p-1.5 shadow-lg">
          {items.map(({ label, Icon, run, danger }) => (
            <button key={label} type="button" role="menuitem" onClick={() => { setOpen(false); run() }}
              className={clsx('flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left font-semibold hover:bg-surface2', danger ? 'text-error' : 'text-text')}>
              <Icon className="size-5 shrink-0" aria-hidden /> {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function LoadedPurchase({ p, showRefreshBanner, embedded, hideFinancials, onBack, backRoute }: {
  p: TradePurchase; showRefreshBanner: boolean; embedded: boolean; hideFinancials: boolean; onBack: () => void; backRoute: string
}) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const bp = useBreakpoint()
  const { ownerOrManager, staff } = useRoleFlags()
  const canEdit = usePermission('purchase_edit') === true
  const business = useSession((s) => s.business)
  const [busy, setBusy] = useState(false)
  const [sheet, setSheet] = useState<null | 'dispatch' | 'paid' | 'damage'>(null)
  const [damageRev, setDamageRev] = useState(0)

  const st = statusOf(p)
  const ds = deliveryOf(p)
  const cancelled = st === 'cancelled' || ds === 'cancelled'
  const received = isDeliveryCommitted(p)
  const paid = st === 'paid' || p.remaining <= 0.009
  const agg = buildAgg(p)
  const twoColumns = !embedded && bp === 'desktop' && !hideFinancials

  /** Runs one server change, shows its result here and refreshes every other page. */
  const run = async (fn: () => Promise<Row>, message: string, failed: string) => {
    if (busy) return
    setBusy(true)
    try {
      const body = await fn()
      qc.setQueryData(purchaseKeys.detail(bid, p.id), parseTradePurchase(body))
      void invalidatePurchases(qc, bid)
      void qc.invalidateQueries({ queryKey: ['stock', bid] })
      void qc.invalidateQueries({ queryKey: ['notifications', bid] })
      toast.success(message)
    } catch (e) {
      toast.error(e instanceof ApiError ? friendlyApiError(e) : failed)
    } finally {
      setBusy(false)
    }
  }
  const undoReceive = async () => {
    const ok = await confirm({ title: 'Undo receiving?', message: `${purchasePackSummary(p) || 'These goods'} will be removed from System stock, and the bill goes back to not received.`, confirmLabel: 'Undo receiving', danger: true })
    if (ok) await run(() => revertPurchaseDelivery(bid, p.id), 'Receiving undone. Stock is updated.', 'Could not undo. Try again.')
  }
  const remove = async () => {
    if (!(await confirm({ title: 'Delete this purchase?', message: deleteWarning(p), confirmLabel: 'Delete', danger: true }))) return
    try {
      await deleteTradePurchase(bid, p.id)
      qc.removeQueries({ queryKey: purchaseKeys.detail(bid, p.id) })
      void invalidatePurchases(qc, bid)
      toast.success('Deleted')
      void navigate(backRoute)
    } catch (e) {
      toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Could not delete')
    }
  }
  const runExport = async (kind: 'share' | 'print' | 'download') => {
    if (busy) return
    setBusy(true)
    try {
      toast.info('Preparing PDF…')
      const pdf = await import('./pdf/purchasePdf')
      const fn = kind === 'share' ? pdf.sharePurchasePdf : kind === 'print' ? pdf.printPurchasePdf : pdf.downloadPurchasePdf
      const r = await fn(bid, p, business)
      if (r.ok) toast.success(r.message)
      else toast.error(r.message)
    } catch {
      toast.error(`Could not ${kind === 'download' ? 'save' : kind} the PDF. Try again.`)
    } finally {
      setBusy(false)
    }
  }

  const goReceive = () => void navigate(staff ? `/staff/receive/${p.id}` : `/purchase/receive/${p.id}`)
  const goEdit = () => void navigate(`/purchase/edit/${p.id}`)
  const menu: MenuEntry[] = hideFinancials ? [] : [
    ...(ownerOrManager && !cancelled && !received && ds === 'pending' ? [{ label: 'Mark on the way', Icon: Truck, run: () => setSheet('dispatch') }] : []),
    ...(!cancelled && !paid && !received ? [{ label: 'Record payment', Icon: Wallet, run: () => setSheet('paid') }] : []),
    { label: 'Save PDF', Icon: FileText, run: () => void runExport('download') },
    { label: 'Share', Icon: Share2, run: () => void runExport('share') },
    { label: 'Print', Icon: Printer, run: () => void runExport('print') },
    ...(ownerOrManager && received ? [{ label: 'Undo receiving', Icon: RotateCcw, run: () => void undoReceive(), danger: true }] : []),
    { label: 'Delete purchase', Icon: Trash2, run: () => void remove(), danger: true },
  ]
  const actions = (
    <div className="flex shrink-0 items-center gap-1">
      {canEdit && !cancelled && (embedded || bp !== 'phone'
        ? <Button small variant="secondary" icon={<Pencil className="size-4" />} onClick={goEdit}>Edit</Button>
        : <button type="button" aria-label="Edit" onClick={goEdit} className="grid size-11 place-items-center rounded-full hover:bg-surface2"><Pencil className="size-5" /></button>)}
      <MoreMenu items={menu} />
    </div>
  )

  return (
    <div data-testid="purchase-detail" className={clsx('@container flex flex-col gap-4 pb-8', embedded && 'pt-3')}>
      <header className="flex items-start gap-1">
        {!embedded && <button type="button" aria-label="Back" onClick={onBack} className="-ml-2 grid size-11 shrink-0 place-items-center rounded-full hover:bg-surface2 tablet:hidden"><ArrowLeft className="size-5" /></button>}
        <div className="min-w-0 flex-1 pt-1.5">
          <BillTitle p={p} embedded={embedded} showMoney={!hideFinancials} />
        </div>
        {actions}
      </header>
      {showRefreshBanner && <div className="h-0.5 w-full animate-pulse rounded bg-primary" role="status" aria-label="Refreshing" />}
      {p.hasMissingDetails && canEdit && (
        <button type="button" onClick={goEdit} className="flex min-h-11 items-center gap-2 self-start rounded-xl border border-border-strong bg-white text-text px-4 text-left font-semibold">
          <NotebookPen className="size-5 shrink-0" aria-hidden /> Some details are missing. Add them
        </button>
      )}
      <div className={clsx(twoColumns && 'grid grid-cols-[minmax(0,1fr)_22rem] items-start gap-6')}>
        <div className="flex min-w-0 flex-col gap-4">
          <BillSteps p={p} staff={staff} owner={ownerOrManager} showMoney={!hideFinancials} received={received} paid={paid} cancelled={cancelled} busy={busy}
            onReceive={goReceive} onPay={() => setSheet('paid')} />
          <BillItems p={p} showMoney={!hideFinancials} received={received} />
        </div>
        <div className={clsx('flex min-w-0 flex-col gap-4', !twoColumns && 'mt-4')}>
          {!hideFinancials && (
            <StatStrip data-testid="summary-strip" items={[
              { label: 'Amount', value: inr(p.totalAmount, 0) },
              { label: 'Weight', value: formatSummaryWeight(agg).split(' + ')[0] },
              // without a selling price nobody knows the profit: say so, not ₹0
              p.lines.some((l) => effectiveLineProfit(l) != null && (l.sellingRate ?? l.sellingCost ?? 0) > 0)
                ? { label: 'Profit', value: inr(agg.sumProfit, 0), tone: agg.sumProfit >= 0 ? 'text-success' : 'text-error' }
                : { label: 'Profit', value: 'No sell price', tone: 'text-muted' },
            ]} />
          )}
          {!hideFinancials && <ChargesAndBalance p={p} agg={agg} startOpen={twoColumns} />}
          {p.storedStatus.toLowerCase() !== 'draft' && <WhatsAppCard bid={bid} p={p} business={business} prices={!hideFinancials} lead={ownerOrManager} />}
          <DamageSection key={damageRev} purchaseId={p.id} canReport={staff || ownerOrManager} canManageStatus={ownerOrManager} onReport={() => setSheet('damage')} />
          <DeliveryTimeline p={p} />
        </div>
      </div>
      {sheet === 'dispatch' && (
        <DispatchSheet open onClose={() => setSheet(null)}
          onSave={(v) => { setSheet(null); void run(() => dispatchPurchase(bid, p.id, v), 'Marked on the way', 'Could not save. Try again.') }} />
      )}
      {sheet === 'paid' && (
        <MarkPaidSheet open paid={p.paidAmount} remaining={p.remaining} onClose={() => setSheet(null)}
          onSave={(v, total) => { setSheet(null); void run(() => (total ? patchPurchasePayment(bid, p.id, v) : addPurchasePayment(bid, p.id, v, p.paidAmount)), 'Payment saved', 'Could not save the payment. Try again.') }} />
      )}
      {sheet === 'damage' && (
        <DamageReportSheet open purchaseId={p.id} initialItemName={p.lines[0]?.itemName} onClose={() => setSheet(null)}
          onDone={() => {
            setSheet(null)
            setDamageRev((n) => n + 1)
            void qc.invalidateQueries({ queryKey: ['damage-reports', bid] })
            toast.success('Damage reported — owner notified')
          }} />
      )}
    </div>
  )
}

function BillTitle({ p, embedded, showMoney }: { p: TradePurchase; embedded: boolean; showMoney: boolean }) {
  const st = statusOf(p)
  const due = showMoney ? dueBadge(p) : null
  const Title = embedded ? 'h2' : 'h1'
  const facts = [
    fmtDate(p.purchaseDate),
    p.brokerName?.trim() && `Broker ${p.brokerName.trim()}`,
    p.invoiceNumber?.trim() && `Invoice ${p.invoiceNumber.trim()}`,
    showMoney && p.paymentDays != null && p.paymentDays > 0 && `Pay in ${p.paymentDays} days`,
  ].filter(Boolean)
  return (
    <>
      <p className="text-lg leading-snug font-bold break-words">{p.supplierName?.trim() || 'Supplier'}</p>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Title className={clsx('text-sm font-semibold whitespace-nowrap text-text', !embedded && 'tablet:sr-only')}>{p.humanId}</Title>
        {due && <StatusBadge tone={due.tone === 'error' ? 'error' : due.tone === 'warning' ? 'warning' : 'info'}>{due.text}</StatusBadge>}
        {(st === 'cancelled' || p.storedStatus.toLowerCase() === 'draft') && <StatusBadge>{st === 'cancelled' ? 'Cancelled' : 'Draft'}</StatusBadge>}
      </div>
      <p className="mt-0.5 text-sm text-muted">{facts.join(' · ')}</p>
    </>
  )
}

/** Ordered → On the way → Received → Paid, with the one next thing to do under it. */
function BillSteps({ p, staff, owner, showMoney, received, paid, cancelled, busy, onReceive, onPay }: {
  p: TradePurchase; staff: boolean; owner: boolean; showMoney: boolean; received: boolean; paid: boolean; cancelled: boolean; busy: boolean
  onReceive: () => void; onPay: () => void
}) {
  const ds = deliveryOf(p)
  const day = (d: Date | null | undefined) => (d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '')
  const steps = [
    { label: 'Ordered', done: true, at: day(p.purchaseDate) },
    { label: 'On the way', done: received || ds !== 'pending', at: day(p.dispatchedAt ?? p.arrivedAt) },
    { label: 'Received', done: received, at: received ? day(p.stockCommittedAt ?? p.deliveredAt) : '' },
    ...(showMoney ? [{ label: 'Paid', done: paid, at: paid ? day(p.paidAt) : '' }] : []),
  ]
  const short = ds === 'partial'
  const waiting = short && !owner
  const canReceive = !cancelled && !received && !waiting && (owner || staff)
  const canPay = !cancelled && received && showMoney && !paid
  const line = cancelled ? 'This purchase was cancelled.'
    : waiting ? 'Short delivery sent. The owner will confirm it.'
    : short ? 'Staff received less than ordered. Check it and confirm.'
    : !received ? (ds === 'pending' ? 'Not received yet.' : 'On the way to the warehouse.')
    : canPay ? `${inr(p.remaining)} left to pay.`
    : showMoney ? 'Received and paid.' : 'Received. The goods are in System stock.'
  const truck = [p.truckNumber?.trim() && `Truck ${p.truckNumber.trim()}`, p.driverContact?.trim(), p.dispatchNote?.trim()].filter(Boolean).join(' · ')
  return (
    <section className="rounded-2xl border border-border bg-card p-4" data-testid="bill-steps" aria-label="Progress">
      {!cancelled && (
        <ol className="flex">
          {steps.map((s, i) => (
            <li key={s.label} className="relative flex min-w-0 flex-1 flex-col items-center text-center" aria-current={!s.done && steps[i - 1]?.done ? 'step' : undefined}>
              {i > 0 && <span aria-hidden className={clsx('absolute top-3 right-1/2 h-0.5 w-full', s.done ? 'bg-success' : 'bg-border')} />}
              <span className={clsx('relative z-[1] grid size-6 place-items-center rounded-full border-2', s.done ? 'border-success bg-success text-white' : 'border-border bg-card')}>
                {s.done && <Check className="size-4" aria-hidden />}
              </span>
              <span className={clsx('mt-1 text-xs font-semibold whitespace-nowrap', s.done ? 'text-text' : 'text-muted')}>{s.label}<span className="sr-only">{s.done ? ', done' : ', not done'}</span></span>
              <span className="min-h-4 text-xs whitespace-nowrap text-muted">{s.at}</span>
            </li>
          ))}
        </ol>
      )}
      <div className={clsx('flex flex-wrap items-center gap-3', !cancelled && 'mt-3 border-t border-border pt-3')}>
        <div className="min-w-48 flex-1">
          <p className="font-semibold">{line}</p>
          {truck && <p className="text-sm break-words text-muted">{truck}</p>}
        </div>
        {canReceive && <Button disabled={busy} className="max-tablet:w-full" onClick={onReceive}>{short ? 'Check and receive' : 'Receive goods'}</Button>}
        {canPay && <Button disabled={busy} className="max-tablet:w-full" onClick={onPay}>Record payment</Button>}
      </div>
    </section>
  )
}

function BillItems({ p, showMoney, received }: { p: TradePurchase; showMoney: boolean; received: boolean }) {
  const pack = purchasePackSummary(p)
  const cols = showMoney ? '@xl:grid-cols-[minmax(0,1fr)_9rem_9rem_7.5rem]' : '@xl:grid-cols-[minmax(0,1fr)_9rem]'
  return (
    <section>
      <h3 className="mb-2 flex items-baseline justify-between gap-3 px-1 font-bold"><span>Items</span>{pack && <span className="text-sm font-semibold text-muted">{pack}</span>}</h3>
      <div className="@container rounded-2xl border border-border bg-card px-4">
        <div className={clsx('hidden gap-x-4 border-b border-border py-2 text-sm text-muted @xl:grid', cols)} aria-hidden>
          <span>Item</span><span className="text-right">Quantity</span>{showMoney && <><span className="text-right">Rate</span><span className="text-right">Amount</span></>}
        </div>
        <ul className="divide-y divide-border">
          {p.lines.map((l, i) => {
            const profit = showMoney ? effectiveLineProfit(l) : null
            const rates = showMoney ? lineRateLabels(l) : null
            const extra = [rates && rates.selling !== '—' && !rates.selling.startsWith('₹0.00') && `Sells at ${rates.selling}`, profit != null && (l.sellingRate ?? l.sellingCost ?? 0) > 0 && `Profit ${inr(profit, 0)}`].filter(Boolean).join(' · ')
            const got = l.receivedQty != null && l.receivedQty < l.qty ? l.receivedQty : null
            return (
              <li key={l.id || i} className={clsx('grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 py-3 @xl:items-baseline', cols)} data-testid="detail-line">
                <span className="min-w-0 font-semibold break-words" title={unitClassificationHint(l)}>{l.itemName}</span>
                {showMoney && <span className="text-right font-bold whitespace-nowrap tabular-nums @xl:order-3">{inr(lineInclusive(l))}</span>}
                <span className="text-sm text-body tabular-nums max-tablet:col-start-1 @xl:order-1 @xl:text-right">{formatLineQtyWeight(l.qty, l.unit, l.kgPerUnit, l.totalWeight)}</span>
                {rates && <span className="text-right text-sm whitespace-nowrap text-body tabular-nums @xl:order-2">{rates.purchase}</span>}
                {(extra || got != null) && (
                  <span className="col-span-full text-sm text-muted @xl:order-4">
                    {got != null && <b className="font-semibold text-warning">{received ? 'Received' : 'Counted'} {formatStockQtyNumber(got)} of {formatStockQtyNumber(l.qty)}{extra ? ' · ' : ''}</b>}
                    {extra}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

/** purchase_delivery_timeline.dart */
const STAGES = ['draft', 'active', 'approved', 'ordered', 'supplier_confirmed', 'in_transit', 'arrived', 'verification_pending', 'verified', 'added_to_stock', 'completed']
interface TrailEvent { at: Date; icon: LucideIcon; title: string; detail?: string | null }
export function deliveryTrail(p: TradePurchase): TrailEvent[] {
  const out: TrailEvent[] = []
  const si = STAGES.indexOf(p.storedStatus.trim().toLowerCase())
  const done = (s: string) => { const i = STAGES.indexOf(s); return i >= 0 && si >= 0 && si >= i }
  const fallback = p.updatedAt ?? p.purchaseDate
  const at = (s: string): Date => {
    switch (s) {
      case 'draft': case 'active': return p.createdAt ?? p.purchaseDate
      case 'in_transit': return p.dispatchedAt ?? fallback
      case 'arrived': return p.arrivedAt ?? fallback
      case 'verification_pending': case 'verified': return p.staffVerifiedAt ?? fallback
      case 'added_to_stock': return p.stockCommittedAt ?? p.deliveredAt ?? fallback
      case 'completed': return p.paidAt ?? fallback
      default: return fallback
    }
  }
  const add = (s: string, icon: LucideIcon, title: string, detail?: string | null) => { if (done(s)) out.push({ at: at(s), icon, title, detail }) }
  add('draft', FileText, 'Draft created')
  add('active', Play, 'Submitted')
  add('approved', ShieldCheck, 'Approved')
  add('ordered', ShoppingCart, 'Ordered')
  add('supplier_confirmed', CircleCheck, 'Supplier confirmed')
  if (p.dispatchedAt) {
    const parts = [p.truckNumber?.trim() ? `Truck ${p.truckNumber.trim()}` : '', p.driverContact?.trim() ?? '', p.dispatchNote?.trim() ?? ''].filter(Boolean)
    out.push({ at: p.dispatchedAt, icon: Truck, title: 'Dispatched by supplier', detail: parts.length ? parts.join(' · ') : null })
  }
  add('arrived', Package, 'Arrived at warehouse', p.deliveryNotes)
  add('verification_pending', ClipboardList, 'Waiting for quantity check')
  if (p.staffVerifiedAt) {
    const who = (p.staffVerifiedByName ?? '').trim()
    let detail: string | null = who ? `By ${who}` : null
    if ((p.staffVerifiedQty ?? 0) > 0) { const q = formatStockQtyNumber(p.staffVerifiedQty!); detail = detail ? `${detail} · ${q} verified` : `${q} verified` }
    out.push({ at: p.staffVerifiedAt, icon: ClipboardCheck, title: 'Quantities checked', detail })
  }
  if (p.stockCommittedAt || isDeliveryCommitted(p)) {
    let detail = 'System stock updated'
    if ((p.deliveredQtyCommitted ?? 0) > 0) detail = `${formatStockQtyNumber(p.deliveredQtyCommitted!)} added to System stock`
    out.push({ at: p.stockCommittedAt ?? p.deliveredAt ?? new Date(), icon: CheckCircle2, title: 'Received into stock', detail })
  }
  add('completed', CircleCheck, 'Purchase completed')
  return out.sort((a, b) => a.at.getTime() - b.at.getTime())
}
function DeliveryTimeline({ p }: { p: TradePurchase }) {
  const events = deliveryTrail(p)
  if (!events.length) return null
  return (
    <details className="group rounded-2xl border border-border bg-card px-4" data-testid="delivery-trail">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between font-bold">History<ChevronDown className="size-5 transition-transform group-open:rotate-180" aria-hidden /></summary>
      <ol className="pb-2">
        {events.map((e, i) => (
          <li key={i} className="flex gap-3 pb-3">
            <e.icon className="mt-0.5 size-5 shrink-0 text-muted" aria-hidden />
            <div className="min-w-0">
              <p className="font-semibold">{e.title}</p>
              <p className="text-sm break-words text-muted">{fmtDateTime(e.at)}{e.detail?.trim() ? ` · ${e.detail.trim()}` : ''}</p>
            </div>
          </li>
        ))}
      </ol>
    </details>
  )
}

/** purchase_detail_damage_section.dart */
const DAMAGE_TYPE: Record<string, string> = { short: 'Short', missing: 'Missing', returned: 'Returned' }
const DAMAGE_REASON: Record<string, string> = { torn_bag: 'Torn bag', wet_damage: 'Wet damage', wrong_item: 'Wrong item', short_weight: 'Short weight', other: 'Other' }
const DAMAGE_STATUS: Record<string, string> = { approved: 'Approved', returned: 'Returned', rejected: 'Rejected' }
function DamageSection({ purchaseId, canReport, canManageStatus, onReport }: { purchaseId: string; canReport: boolean; canManageStatus: boolean; onReport: () => void }) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const q = useQuery({ queryKey: ['damage-reports', bid, purchaseId], queryFn: () => listPurchaseDamageReports(bid, purchaseId), enabled: open && !!bid })
  const rows = q.data ?? []
  const pending = rows.filter((r) => String(r.status ?? 'pending') === 'pending').length
  const patch = async (id: string, status: string) => {
    setBusyId(id)
    try {
      await patchDamageReportStatus(bid, id, status)
      void qc.invalidateQueries({ queryKey: ['damage-reports', bid] })
    } catch (e) {
      toast.error(friendlyApiError(e))
    } finally {
      setBusyId(null)
    }
  }
  return (
    <section className="rounded-2xl border border-border bg-card" data-testid="damage-section">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-14 w-full items-center justify-between px-4 text-left font-bold">
        <span>Damage / returns{rows.length ? ` (${rows.length})` : ''}{pending ? ` · ${pending} pending` : ''}</span>
        <ChevronDown className={clsx('size-5 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="px-4 pb-4">
          {canReport && <Button variant="ghost" small icon={<TriangleAlert className="size-[18px]" />} onClick={onReport}>Report damage</Button>}
          {q.isPending ? <div className="mt-2 h-1 w-full animate-pulse rounded bg-primary/40" />
            : q.isError ? (
              <div className="py-4 text-center">
                <p className="font-bold">Could not load damage reports</p>
                <p className="text-body">Check your connection, then retry.</p>
                <Button className="mt-2" small onClick={() => void q.refetch()}>Retry</Button>
              </div>
            ) : rows.length === 0 ? (
              <div className="py-4 text-center">
                <p className="font-bold">No damage reports</p>
                <p className="text-body">No damage or short-delivery reports for this purchase.</p>
              </div>
            ) : rows.map((r) => {
              const id = String(r.id ?? '')
              const status = String(r.status ?? 'pending')
              const created = r.created_at ? new Date(String(r.created_at)) : null
              const unit = r.unit ? String(r.unit) : ''
              const line = [
                DAMAGE_TYPE[String(r.damage_type ?? 'damaged')] ?? 'Damaged',
                DAMAGE_REASON[String(r.reason ?? '')] ?? '',
                r.qty_damaged != null ? `Qty ${String(r.qty_damaged)}${unit ? ` ${unit}` : ''}` : '',
                r.reported_by ? `By ${String(r.reported_by)}` : '',
                created && !Number.isNaN(created.getTime()) ? created.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '',
              ].filter(Boolean).join(' · ')
              return (
                <div key={id} className="flex gap-3 border-t border-border py-2" data-testid="damage-row">
                  <span className="h-fit rounded-full bg-surface2 px-2 py-0.5 text-sm font-bold">{DAMAGE_STATUS[status] ?? 'Pending'}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{String(r.item_name ?? 'Item')}</p>
                    <p className="text-sm text-body">{line}</p>
                    {canManageStatus && status === 'pending' && id && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {(['approved', 'returned', 'rejected'] as const).map((s) => (
                          <Button key={s} small variant="secondary" disabled={busyId === id} onClick={() => void patch(id, s)}>
                            {s === 'approved' ? 'Approve' : s === 'returned' ? 'Return' : 'Reject'}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
        </div>
      )}
    </section>
  )
}

/** _chargesAndBalanceCollapsible + _miniCharges + _balanceRows */
function ChargesAndBalance({ p, agg, startOpen }: { p: TradePurchase; agg: DetailAgg; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const tiny = (k: string, v: string) => (
    <div key={k} className="flex justify-between gap-2 py-0.5 text-sm"><span className="truncate text-body">{k}</span><span className="truncate text-right font-semibold">{v}</span></div>
  )
  const rows: ReactNode[] = []
  if (agg.headerDiscountPct > 1e-6) rows.push(tiny('Purchase discount', `${agg.headerDiscountPct.toFixed(1)}% (−${inr(agg.discountRupeeEffect)})`))
  rows.push(tiny('Freight', agg.freightIncluded ? 'Included' : agg.freight > 1e-6 ? inr(agg.freight) : '—'))
  rows.push(tiny('Commission', agg.commission > 1e-6 ? inr(agg.commission) : '—'))
  rows.push(tiny('Billty', agg.billty > 1e-6 ? inr(agg.billty) : '—'))
  rows.push(tiny('Delivered', agg.delivered > 1e-6 ? inr(agg.delivered) : '—'))
  return (
    <section className="rounded-2xl border border-border bg-card px-4" data-testid="charges-balance">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-14 w-full items-center justify-between text-left">
        <span className="font-bold">Charges &amp; balance</span>
        <ChevronDown className={clsx('size-5 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="pb-4">
          <div>{rows}</div>
          <div className="mt-2 border-t border-border pt-2">
            <div className="flex justify-between gap-2"><span className="font-bold">Balance</span><span className="truncate text-right text-lg font-extrabold tabular-nums">{inr(p.remaining)}</span></div>
            {p.dueDate && <div className="mt-1.5 flex justify-between gap-2"><span className="text-body">Due</span><span className="font-semibold">{p.dueDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span></div>}
          </div>
        </div>
      )}
    </section>
  )
}

export default function PurchaseDetailPage() {
  const { purchaseId = '' } = useParams()
  return <PurchaseDetailView purchaseId={purchaseId} />
}
