/**
 * Port of features/purchase/presentation/purchase_detail_page.dart and its widgets:
 * purchase_detail_header, _summary_strip, _delivery_banner, purchase_delivery_timeline, _line_row,
 * _damage_section, _action_bar (+ sheets in components/DetailSheets.tsx).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import {
  ArrowLeft, CheckCircle2, CircleCheck, ChevronDown, ClipboardCheck, ClipboardList, FileText, Hourglass, MoreVertical,
  NotebookPen, Package, Pencil, Play, Printer, Share2, ShieldCheck, ShoppingCart, Trash2, TriangleAlert, Truck, type LucideIcon,
} from '@/ui/icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useBusinessId, useIsStaff, usePermission, useSession } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, confirm, SkeletonList, useBreakpoint } from '@/ui'
import { toast } from '@/ui/Toast'
import {
  arrivePurchase, deleteTradePurchase, dispatchPurchase, getTradePurchase, listPurchaseDamageReports, patchDamageReportStatus,
  patchPurchasePayment, revertPurchaseDelivery, type Row,
} from './api'
import { DELIVERY_ICON, DeliveryBadge } from './components/DeliveryBadge'
import { DamageReportSheet, DispatchSheet, MarkPaidSheet, StaffVerificationSheet, type DispatchValues } from './components/DetailSheets'
import {
  buildAgg, dueBadge, effectiveLineProfit, formatStockQtyNumber, formatSummaryWeight, formatSummaryWeightSecondary, inr,
  lineInclusive, lineRateLabels, unitClassificationHint, type DetailAgg,
} from './domain/detailDisplay'
import { formatLineQtyWeight, purchasePackSummary } from './domain/packDisplay'
import { findPurchaseStockCommitIssues } from './domain/stockCommitPreflight'
import {
  DELIVERY_STATUS_COLOR, deliveryNeedsStaffAction, deliveryOf, deliveryReadyForOwnerCommit, isDeliveryCommitted, parseTradePurchase,
  PURCHASE_STATUS_COLOR, PURCHASE_STATUS_LABEL, statusOf, type DeliveryStatus, type TradePurchase,
} from './domain/tradePurchase'
import { invalidatePurchases, purchaseKeys } from './queries'
import { commitPurchaseStockFromDetail, resolveOrShowBlocked, useCatalogForCommit, useCommitCtx } from './stockCommit'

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
  const back = () => (window.history.length > 1 && !embedded ? void navigate(-1) : void navigate(backRoute))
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
            <div className="flex items-start gap-2 bg-warning-bg p-3">
              <Hourglass className="mt-0.5 size-5 shrink-0 text-[#9a3412]" aria-hidden />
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

/** _LoadedPurchaseScaffold */
function LoadedPurchase({ p, showRefreshBanner, embedded, hideFinancials, onBack, backRoute }: {
  p: TradePurchase; showRefreshBanner: boolean; embedded: boolean; hideFinancials: boolean; onBack: () => void; backRoute: string
}) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [menu, setMenu] = useState(false)

  const confirmDelete = async () => {
    setMenu(false)
    if (!(await confirm({ title: 'Delete this purchase?', message: `Remove ${p.humanId}?`, confirmLabel: 'Delete', danger: true }))) return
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

  const more = statusOf(p) !== 'cancelled' && !hideFinancials && (
    <div className="relative">
      <button type="button" aria-label="More" title="More" onClick={() => setMenu((v) => !v)} className="grid size-12 place-items-center rounded-md hover:bg-surface2"><MoreVertical /></button>
      {menu && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-56 rounded-md border border-border bg-card p-1 shadow-lg">
          <button type="button" role="menuitem" onClick={() => void confirmDelete()} className="flex min-h-12 w-full items-center gap-3 rounded px-3 font-semibold text-error hover:bg-error-bg">
            <Trash2 className="size-5" aria-hidden /> Delete purchase
          </button>
        </div>
      )}
    </div>
  )

  return (
    <div data-testid="purchase-detail" className={clsx('flex flex-col', embedded && 'min-h-full', !embedded && '-mx-4 min-h-[calc(100dvh-4rem)] px-4 tablet:-mt-4 tablet:px-3')}>
      {embedded ? <div className="flex min-h-12 items-center justify-between"><h2 className="text-lg font-bold text-primary">{p.humanId}</h2>{more}</div>
        : <BackBar title={p.humanId} onBack={onBack} actions={more} />}
      {showRefreshBanner && (
        <div>
          <div className="h-0.5 w-full animate-pulse bg-primary" />
          <p className="bg-[#E8F4F2] px-3 py-1.5 font-bold text-[#0f766e]">Refreshing latest totals…</p>
        </div>
      )}
      <PurchaseDetailBody p={p} hideFinancials={hideFinancials} embedded={embedded} />
    </div>
  )
}

/** PurchaseDetailBody */
function PurchaseDetailBody({ p, hideFinancials, embedded }: { p: TradePurchase; hideFinancials: boolean; embedded: boolean }) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const bp = useBreakpoint()
  const { ownerOrManager, staff } = useRoleFlags()
  const canEdit = usePermission('purchase_edit') === true
  const business = useSession((s) => s.business)
  const catalog = useCatalogForCommit(bid)
  const commitCtx = { ...useCommitCtx(bid), onPurchase: (body: Row) => applyPurchase(body) }
  const [deliveryBusy, setDeliveryBusy] = useState(false)
  const [exportBusy, setExportBusy] = useState(false)
  const [paymentBusy, setPaymentBusy] = useState(false)
  const [sheet, setSheet] = useState<null | 'dispatch' | 'paid' | 'verify' | 'damage'>(null)
  const [damageRev, setDamageRev] = useState(0)

  const st = statusOf(p)
  const ds = deliveryOf(p)
  const paidPending = st === 'paid' || (p.remaining <= 0.009 && st !== 'cancelled')
  const agg = buildAgg(p)
  const catalogLoading = catalog.isPending
  const setupIssues = catalog.data ? findPurchaseStockCommitIssues(p, catalog.data) : []
  const canCommitNow = ownerOrManager && !catalogLoading && setupIssues.length === 0
  const desktop = !embedded && bp === 'desktop'

  function applyPurchase(body: Row) {
    qc.setQueryData(purchaseKeys.detail(bid, p.id), parseTradePurchase(body))
  }
  /** _afterDeliveryMutation */
  const afterDelivery = (body: Row, message: string) => {
    applyPurchase(body)
    void invalidatePurchases(qc, bid)
    void qc.invalidateQueries({ queryKey: ['stock', bid] })
    void qc.invalidateQueries({ queryKey: ['notifications', bid] })
    toast.success(message)
  }
  const guard = async (fn: () => Promise<void>) => {
    if (deliveryBusy) return
    setDeliveryBusy(true)
    try { await fn() } finally { setDeliveryBusy(false) }
  }

  const doDispatch = (v: DispatchValues) => {
    setSheet(null)
    void guard(async () => {
      try { afterDelivery(await dispatchPurchase(bid, p.id, v), 'Marked as dispatched') }
      catch (e) { toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Could not update dispatch. Try again.') }
    })
  }
  const doArrive = () => void guard(async () => {
    try { afterDelivery(await arrivePurchase(bid, p.id), 'Marked arrived at warehouse') }
    catch (e) { toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Could not mark arrival. Try again.') }
  })
  const doCommit = () => {
    if (deliveryBusy) return
    if (catalogLoading) return toast.info('Loading catalog — wait a moment, then try again.')
    if (!catalog.data) {
      void catalog.refetch()
      return toast.info('Catalog not loaded — retrying. Try commit again in a moment.')
    }
    void guard(() => commitPurchaseStockFromDetail(commitCtx, p))
  }
  const doRevert = async () => {
    if (deliveryBusy) return
    const ok = await confirm({ title: 'Revert delivery?', message: 'This will reverse stock added for this purchase and reset delivery to pending.', confirmLabel: 'Revert stock', danger: true })
    if (!ok) return
    await guard(async () => {
      try { afterDelivery(await revertPurchaseDelivery(bid, p.id), 'Delivery reverted · stock reversed') }
      catch (e) { toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Could not revert delivery. Try again.') }
    })
  }
  const doPayment = async (v: number) => {
    setSheet(null)
    if (paymentBusy) return
    setPaymentBusy(true)
    try {
      applyPurchase(await patchPurchasePayment(bid, p.id, v))
      void invalidatePurchases(qc, bid)
      toast.success('Payment saved')
    } catch (e) {
      toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Something went wrong. Please try again.')
    } finally {
      setPaymentBusy(false)
    }
  }
  /** _runExport */
  const runExport = async (kind: 'share' | 'print' | 'download') => {
    if (exportBusy) return
    setExportBusy(true)
    try {
      toast.info('Preparing PDF…')
      const pdf = await import('./pdf/purchasePdf')
      const fn = kind === 'share' ? pdf.sharePurchasePdf : kind === 'print' ? pdf.printPurchasePdf : pdf.downloadPurchasePdf
      const r = await fn(bid, p, business)
      if (r.ok) toast.success(r.message)
      else toast.error(r.message)
    } catch {
      toast.error(kind === 'share' ? 'Unable to share purchase PDF.' : kind === 'print' ? 'Unable to print purchase PDF.' : 'Unable to export purchase PDF.')
    } finally {
      setExportBusy(false)
    }
  }
  const goEdit = () => void navigate(`/purchase/edit/${p.id}`)

  const main = (
    <div className="flex flex-col pb-4">
      {p.hasMissingDetails && (
        <button type="button" disabled={!canEdit} onClick={goEdit}
          className="mb-2 inline-flex min-h-11 w-fit items-center gap-2 rounded-full border border-[#b45309]/35 bg-accent-soft px-3 font-bold text-[#78350f] disabled:opacity-70">
          <NotebookPen className="size-[18px] text-[#78350f]" aria-hidden /> Details pending — tap to complete
        </button>
      )}
      <DetailHeader p={p} paidPending={paidPending} />
      {!hideFinancials ? (
        <SummaryStrip
          amount={inr(p.totalAmount, 0)}
          weightPrimary={formatSummaryWeight(agg)}
          weightSecondary={formatSummaryWeightSecondary(agg)}
          profit={inr(agg.sumProfit, 0)}
          profitPositive={agg.sumProfit >= 0}
        />
      ) : <div className="h-3" />}
      <p className="mt-2 text-sm font-semibold text-body">Qty · {purchasePackSummary(p) || '—'}</p>
      <div className="h-2" />
      {deliveryReadyForOwnerCommit(ds) && ownerOrManager && setupIssues.length > 0 && (
        <button type="button" onClick={() => void resolveOrShowBlocked(commitCtx, p, setupIssues)} data-testid="commit-setup-banner"
          className="mb-2 w-full rounded-[10px] border border-error/35 bg-[#FEF2F2] p-3 text-left">
          <span className="flex items-center gap-2 text-base font-extrabold text-error">
            <TriangleAlert className="size-5" aria-hidden />
            {setupIssues.length} line{setupIssues.length === 1 ? '' : 's'} need unit setup before commit
          </span>
          <span className="mt-1 block text-base text-[#7f1d1d]/75">Tap to see what to fix in catalog or purchase</span>
        </button>
      )}
      {deliveryReadyForOwnerCommit(ds) && ownerOrManager && catalogLoading && <p className="mb-2 font-semibold text-muted">Loading catalog for commit checks…</p>}
      <DeliveryBanner
        p={p}
        ownerOrManager={ownerOrManager}
        staff={staff}
        busy={deliveryBusy}
        onDispatch={ownerOrManager ? () => setSheet('dispatch') : undefined}
        onArrive={staff ? doArrive : undefined}
        onVerify={staff || ownerOrManager ? () => setSheet('verify') : undefined}
        onCommit={canCommitNow ? doCommit : undefined}
        onRevert={ownerOrManager ? () => void doRevert() : undefined}
      />
      <DeliveryTimeline p={p} />
      <h3 className="mt-4 mb-2 text-base font-extrabold">Items</h3>
      {p.lines.map((l, i) => {
        const pr = hideFinancials ? null : effectiveLineProfit(l)
        const rates = hideFinancials ? null : lineRateLabels(l)
        return (
          <div key={l.id || i} className="mb-1.5 rounded-md border border-border bg-card p-3" data-testid="detail-line">
            <div className="flex gap-1.5 font-bold">
              <span className="text-muted">{i + 1}.</span>
              <span title={unitClassificationHint(l)}>{l.itemName}</span>
            </div>
            <p className="mt-1.5 font-semibold text-body">{formatLineQtyWeight(l.qty, l.unit, l.kgPerUnit, l.totalWeight)}</p>
            {!hideFinancials && (
              <>
                <div className="mt-1.5 grid grid-cols-2 gap-2 text-sm text-body">
                  <span>P: {rates?.purchase ?? '—'}</span>
                  <span>S: {rates?.selling ?? '—'}</span>
                </div>
                <div className="mt-1 flex justify-between"><span className="text-body">Line total</span><span className="font-extrabold tabular-nums">{inr(lineInclusive(l))}</span></div>
                {pr != null && (
                  <div className="mt-0.5 flex justify-between">
                    <span className="text-body">Profit</span>
                    <span className={clsx('font-bold tabular-nums', pr >= 0 ? 'text-[#0f766e]' : 'text-error')}>{inr(pr)}</span>
                  </div>
                )}
              </>
            )}
          </div>
        )
      })}
      <div className="h-3.5" />
      <DamageSection
        key={damageRev}
        purchaseId={p.id}
        canReport={staff || ownerOrManager}
        canManageStatus={ownerOrManager}
        onReport={() => setSheet('damage')}
      />
    </div>
  )

  const charges = !hideFinancials && <ChargesAndBalance p={p} agg={agg} />

  return (
    <>
      {desktop && !hideFinancials ? (
        <div className="flex flex-1 gap-0">
          <div className="min-w-0 flex-[58] pr-4">{main}</div>
          <div className="flex-[42] border-l border-border pl-4">{charges}</div>
        </div>
      ) : (
        <div>{main}{charges}<div className="h-4" /></div>
      )}
      <ActionBar
        p={p}
        hideFinancials={hideFinancials}
        busy={exportBusy}
        onMarkPaid={st !== 'paid' && st !== 'cancelled' ? () => setSheet('paid') : undefined}
        onEdit={st === 'cancelled' || !canEdit ? undefined : goEdit}
        onExportPdf={() => void runExport('download')}
        onShare={() => void runExport('share')}
        onPrint={() => void runExport('print')}
      />
      {sheet === 'dispatch' && <DispatchSheet open onClose={() => setSheet(null)} onSave={doDispatch} />}
      {sheet === 'paid' && <MarkPaidSheet open remaining={p.remaining} onClose={() => setSheet(null)} onSave={(v) => void doPayment(v)} />}
      {sheet === 'verify' && (
        <StaffVerificationSheet open purchase={p} onClose={() => setSheet(null)}
          onDone={(body) => {
            setSheet(null)
            afterDelivery(body, 'Verification saved. Stock is added automatically when item units are set up.')
            setDamageRev((n) => n + 1)
            void qc.invalidateQueries({ queryKey: ['damage-reports', bid] })
          }} />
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
    </>
  )
}

function Pill({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="inline-flex min-h-7 items-center rounded-md border px-2 text-sm font-bold"
      style={{ color, borderColor: `${color}59`, background: `${color}1f` }}>{children}</span>
  )
}

/** purchase_detail_header.dart */
function DetailHeader({ p, paidPending }: { p: TradePurchase; paidPending: boolean }) {
  const st = statusOf(p)
  const sup = (p.supplierName ?? '—').trim() || '—'
  const bro = (p.brokerName ?? '—').trim() || '—'
  const img = (p.brokerImageUrl ?? '').trim()
  const [imgOk, setImgOk] = useState(true)
  const due = dueBadge(p)
  const dueColor = due ? { error: '#b42318', warning: '#c2410c', info: '#1E6091' }[due.tone] : ''
  const initials = bro === '—' ? '—' : bro.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')
  return (
    <div>
      <p className="text-xl font-extrabold uppercase">{sup}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <DeliveryBadge status={deliveryOf(p)} compact />
        <Pill color={PURCHASE_STATUS_COLOR[st]}>{paidPending ? 'Paid' : PURCHASE_STATUS_LABEL[st]}</Pill>
        {due && <Pill color={dueColor}>{due.text}</Pill>}
        {p.storedStatus.toLowerCase() === 'draft' && <Pill color="#c2410c">Draft</Pill>}
      </div>
      <div className="mt-2 flex items-center gap-2">
        {img && imgOk
          ? <img src={img} alt="" className="size-7 rounded-full object-cover" onError={() => setImgOk(false)} />
          : <span className="grid size-7 place-items-center rounded-full bg-primary text-xs font-bold text-white">{initials}</span>}
        <span className="text-body">Broker: {bro}</span>
      </div>
      <p className="mt-1 font-semibold">{fmtDate(p.purchaseDate)}</p>
      {p.paymentDays != null && <p className="text-body">Payment terms: {p.paymentDays} days</p>}
      {p.invoiceNumber?.trim() && <p className="text-body">Ref: {p.invoiceNumber.trim()}</p>}
    </div>
  )
}

/** purchase_detail_summary_strip.dart */
function SummaryStrip({ amount, weightPrimary, weightSecondary, profit, profitPositive }: {
  amount: string; weightPrimary: string; weightSecondary: string | null; profit: string; profitPositive: boolean
}) {
  const col = (label: string, value: string, cls: string, sub?: string | null) => (
    <div className="flex-1 px-2 py-3 text-center">
      <p className="text-xs font-bold tracking-wide text-[#888]">{label}</p>
      <p className={clsx('mt-1 text-lg font-extrabold tabular-nums', cls)}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted">{sub}</p>}
    </div>
  )
  return (
    <div className="mt-3.5 flex divide-x divide-[#eee] rounded-md border border-[#D8D5D0] bg-white" data-testid="summary-strip">
      {col('AMOUNT', amount, 'text-text')}
      {col('WEIGHT', weightPrimary, 'text-text', weightSecondary)}
      {col('PROFIT', profit, profitPositive ? 'text-[#1B6B5A]' : 'text-[#b91c1c]')}
    </div>
  )
}

/** purchase_detail_delivery_banner.dart */
function DeliveryBanner({ p, ownerOrManager, staff, busy, onDispatch, onArrive, onVerify, onCommit, onRevert }: {
  p: TradePurchase; ownerOrManager: boolean; staff: boolean; busy: boolean
  onDispatch?: () => void; onArrive?: () => void; onVerify?: () => void; onCommit?: () => void; onRevert?: () => void
}) {
  const ds = deliveryOf(p)
  const color = DELIVERY_STATUS_COLOR[ds]
  const Icon = DELIVERY_ICON[ds]
  const title: Record<DeliveryStatus, string> = {
    pending: ownerOrManager ? 'Dispatch delivery' : 'Awaiting supplier dispatch',
    dispatched: staff ? 'Confirm warehouse arrival' : 'Shipment en route to warehouse',
    in_transit: staff ? 'Confirm warehouse arrival' : 'Shipment en route to warehouse',
    arrived: 'Verify item quantities',
    staff_verifying: 'Verify item quantities',
    staff_verified: ownerOrManager ? 'Commit stock to warehouse' : 'Staff verified — awaiting owner commit',
    partial: ownerOrManager ? 'Commit stock to warehouse' : 'Staff verified — awaiting owner commit',
    stock_committed: 'Stock added to inventory',
    cancelled: 'Purchase cancelled',
  }
  const committedAt = p.stockCommittedAt ?? p.deliveredAt
  const verifiedSub = staff && onCommit ? 'Quantities verified — tap Commit to update system stock' : 'Staff verified — commit to system stock when ready'
  const subtitle: Record<DeliveryStatus, string> = {
    stock_committed: committedAt ? `Committed on ${fmtDate(committedAt)}` : 'Stock updated in warehouse inventory',
    staff_verified: verifiedSub,
    partial: verifiedSub,
    arrived: 'Count items received at warehouse and submit verification',
    staff_verifying: 'Count items received at warehouse and submit verification',
    dispatched: 'Vehicle is in transit. Mark arrived once delivery reaches warehouse',
    in_transit: 'Vehicle is in transit. Mark arrived once delivery reaches warehouse',
    pending: ownerOrManager ? 'Mark dispatched once the supplier ships this order' : 'Awaiting supplier dispatch confirmation',
    cancelled: 'This purchase has been cancelled',
  }
  const meta = [p.truckNumber?.trim() ? `Truck ${p.truckNumber.trim()}` : '', p.driverContact?.trim() ?? '', p.dispatchNote?.trim() ?? ''].filter(Boolean)
  const actions: { label: string; fn: () => void; variant: 'primary' | 'secondary' | 'danger' }[] = []
  if (ownerOrManager && ds === 'pending' && onDispatch) actions.push({ label: 'Mark dispatched', fn: onDispatch, variant: 'primary' })
  if (staff && ['pending', 'dispatched', 'in_transit'].includes(ds) && onArrive) actions.push({ label: 'Mark arrived at warehouse', fn: onArrive, variant: 'primary' })
  if ((staff || ownerOrManager) && deliveryNeedsStaffAction(ds) && onVerify) actions.push({ label: 'Submit warehouse counts', fn: onVerify, variant: 'secondary' })
  if (ownerOrManager && deliveryReadyForOwnerCommit(ds) && onCommit) actions.push({ label: 'Commit to stock', fn: onCommit, variant: 'primary' })
  if (ownerOrManager && ds === 'stock_committed' && onRevert) actions.push({ label: 'Revert delivery & stock', fn: onRevert, variant: 'danger' })
  return (
    <section className="rounded-lg border p-3" style={{ borderColor: `${color}73`, background: `${color}14` }} data-testid="delivery-banner">
      <div className="flex gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full" style={{ background: `${color}26` }}><Icon className="size-5" style={{ color }} aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="rounded bg-text px-1.5 py-0.5 text-[11px] font-extrabold tracking-wide text-white">NEXT STEP</span>
            <span className="font-extrabold">{title[ds]}</span>
          </div>
          <p className="mt-1 text-body">{subtitle[ds]}</p>
          {meta.length > 0 && <p className="mt-1 text-sm text-muted">{meta.join(' • ')}</p>}
        </div>
      </div>
      {actions.length > 0 && (
        <div className="mt-3 flex flex-col gap-2">
          {busy && <div className="h-0.5 w-full animate-pulse bg-primary" />}
          {actions.map((a) => <Button key={a.label} block variant={a.variant} disabled={busy} onClick={a.fn}>{a.label}</Button>)}
        </div>
      )}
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
  add('verification_pending', ClipboardList, 'Verification pending')
  if (p.staffVerifiedAt) {
    const who = (p.staffVerifiedByName ?? '').trim()
    let detail: string | null = who ? `By ${who}` : null
    if ((p.staffVerifiedQty ?? 0) > 0) { const q = formatStockQtyNumber(p.staffVerifiedQty!); detail = detail ? `${detail} · ${q} verified` : `${q} verified` }
    out.push({ at: p.staffVerifiedAt, icon: ClipboardCheck, title: 'Staff verification submitted', detail })
  }
  if (p.stockCommittedAt || isDeliveryCommitted(p)) {
    let detail = 'Stock updated in warehouse'
    if ((p.deliveredQtyCommitted ?? 0) > 0) detail = `${formatStockQtyNumber(p.deliveredQtyCommitted!)} committed to stock`
    out.push({ at: p.stockCommittedAt ?? p.deliveredAt ?? new Date(), icon: CheckCircle2, title: 'Committed to stock', detail })
  }
  add('completed', CircleCheck, 'Purchase completed')
  return out.sort((a, b) => a.at.getTime() - b.at.getTime())
}
function DeliveryTimeline({ p }: { p: TradePurchase }) {
  const events = deliveryTrail(p)
  if (!events.length) return null
  return (
    <section className="mt-3" data-testid="delivery-trail">
      <h3 className="mb-2 text-base font-extrabold">Delivery trail</h3>
      {events.map((e, i) => (
        <div key={i} className="flex gap-2.5 pb-2.5">
          <e.icon className="mt-0.5 size-[18px] shrink-0 text-primary" aria-hidden />
          <div>
            <p className="text-sm text-muted">{fmtDateTime(e.at)}</p>
            <p className="font-bold">{e.title}</p>
            {e.detail?.trim() && <p className="text-sm text-body">{e.detail}</p>}
          </div>
        </div>
      ))}
    </section>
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
    <section className="rounded-lg border border-border bg-card" data-testid="damage-section">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-14 w-full items-center justify-between px-3 text-left font-bold">
        <span>Damage / returns{rows.length ? ` (${rows.length})` : ''}{pending ? ` · ${pending} pending` : ''}</span>
        <ChevronDown className={clsx('size-5 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="px-3 pb-3">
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
function ChargesAndBalance({ p, agg }: { p: TradePurchase; agg: DetailAgg }) {
  const [open, setOpen] = useState(false)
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
    <section className="mt-2" data-testid="charges-balance">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-14 w-full items-center justify-between text-left">
        <span><span className="block font-extrabold">Charges &amp; balance</span><span className="block text-sm text-body">Freight, commission, payment</span></span>
        <ChevronDown className={clsx('size-5 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div>
          <div>{rows}</div>
          <div className="mt-2 rounded-md border border-primary/20 bg-primary-soft p-3">
            <div className="flex justify-between gap-2"><span className="font-bold">Balance</span><span className="truncate text-right text-lg font-extrabold tabular-nums">{inr(p.remaining)}</span></div>
            {p.dueDate && <div className="mt-1.5 flex justify-between gap-2"><span className="text-body">Due</span><span className="font-semibold">{p.dueDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span></div>}
          </div>
        </div>
      )}
    </section>
  )
}

/** purchase_detail_action_bar.dart */
function ActionBar({ p, hideFinancials, busy, onMarkPaid, onEdit, onExportPdf, onShare, onPrint }: {
  p: TradePurchase; hideFinancials: boolean; busy: boolean
  onMarkPaid?: () => void; onEdit?: () => void; onExportPdf: () => void; onShare: () => void; onPrint: () => void
}) {
  if (hideFinancials && !onEdit) return null
  const st = statusOf(p)
  const showMarkPaid = !hideFinancials && st !== 'paid' && st !== 'cancelled'
  const chip = (label: string, Icon: LucideIcon, fn?: () => void) => (
    <Button key={label} variant="secondary" small disabled={!fn || busy} icon={<Icon className="size-[18px]" />} onClick={fn} className="shrink-0">{label}</Button>
  )
  return (
    <div className="sticky bottom-0 z-10 -mx-3 mt-auto border-t-2 border-border bg-card px-3 pt-3 max-tablet:-mx-4 max-tablet:px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]" data-testid="detail-action-bar">
      {showMarkPaid && (
        <Button block className="mb-2.5" icon={<CheckCircle2 className="size-[18px]" />} disabled={!onMarkPaid} onClick={onMarkPaid}>Mark as Paid</Button>
      )}
      <div className="flex gap-2 overflow-x-auto sm:flex-wrap">
        {onEdit && chip('Edit', Pencil, onEdit)}
        {!hideFinancials && (
          <>
            {chip('Export PDF', FileText, onExportPdf)}
            {chip('Share', Share2, onShare)}
            {chip('Print', Printer, onPrint)}
          </>
        )}
      </div>
    </div>
  )
}

export default function PurchaseDetailPage() {
  const { purchaseId = '' } = useParams()
  return <PurchaseDetailView purchaseId={purchaseId} />
}
