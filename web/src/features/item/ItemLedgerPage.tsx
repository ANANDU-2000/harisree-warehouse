/** Port of trade_ledger_page.dart, kind = catalogItem (route /catalog/item/:itemId/ledger). */
import { purchaseLink } from '@/features/purchase/links'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { ArrowLeft, FileText, Pencil, RefreshCw, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, bizPath } from '@/api/client'
import { useBusinessId, useSession } from '@/auth/session'
import { deleteTradePurchase, listTradePurchases } from '@/features/purchase/api'
import { displayPurchaseRate, displaySellingRate, purchaseRateSuffix, sellingRateSuffix } from '@/features/purchase/domain/detailDisplay'
import { formatLineQtyWeight } from '@/features/purchase/domain/packDisplay'
import { parseTradePurchase, PURCHASE_STATUS_COLOR, statusOf, type TradePurchase } from '@/features/purchase/domain/tradePurchase'
import { PURCHASE_STATUS_LABEL } from '@/features/purchase/domain/tradePurchase'
import { invalidatePurchases } from '@/features/purchase/queries'
import { formatStockQtyNumber } from '@/features/stock/stockList'
import { Button, confirm, EmptyState, ErrorState, Sheet, SkeletonList, toast } from '@/ui'
import {
  buildItemStatementPdf, chipRange, dOnly, downloadItemStatement, itemLineBelongsToCatalog, itemStatementFilename, LEDGER_DATE_CHIPS, ledgerSummary,
  lineKgEstimate, reportLineAmountInr, visibleLedgerPurchases, type LedgerDateChip,
} from './itemLedger'

const inr = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Math.round(n))
const ymd = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const toInput = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const fromInput = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y!, m! - 1, d!) }
const errText = (e: unknown, fb: string) => (e instanceof ApiError && typeof e.detail === 'string' ? e.detail : fb)

function Party({ label, name, phone }: { label: string; name: string | null; phone: string | null }) {
  const n = name?.trim() ?? '', p = phone?.trim() ?? ''
  if (!n && !p) return null
  return (
    <div className="mt-2">
      <p className="text-xs font-bold uppercase text-muted">{label}</p>
      <div className="flex items-center gap-2"><span className="flex-1 text-sm font-semibold text-text">{n || '—'}</span>{p && <a href={`tel:${p}`} aria-label="Call" className="grid min-h-11 place-items-center rounded-md px-3 text-sm font-semibold text-primary">{p}</a>}</div>
    </div>
  )
}

export default function ItemLedgerPage() {
  const { itemId = '' } = useParams()
  const bid = useBusinessId()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const bizName = useSession((s) => s.business?.name ?? '')
  const init = chipRange('This Month')
  const [chip, setChip] = useState<LedgerDateChip>('This Month')
  const [from, setFrom] = useState(init.from)
  const [to, setTo] = useState(init.to)
  const [search, setSearch] = useState('')
  const [custom, setCustom] = useState(false)
  const [cf, setCf] = useState('')
  const [ct, setCt] = useState('')
  const [pdfBusy, setPdfBusy] = useState(false)

  const item = useQuery({ queryKey: ['catalog', bid, 'item', itemId], enabled: !!bid && !!itemId, queryFn: () => api<Record<string, unknown>>(bizPath(bid, `/catalog-items/${itemId}`)), retry: 1 })
  const q = useQuery({
    queryKey: ['purchase', bid, 'item-ledger', itemId], enabled: !!bid && !!itemId, retry: 1,
    queryFn: async ({ signal }) => {
      const raw = await listTradePurchases(bid, { limit: 200, status: 'all', catalogItemId: itemId, includeLines: true, signal })
      const out: TradePurchase[] = []
      for (const e of raw) { try { out.push(parseTradePurchase(e)) } catch { /* skip malformed */ } }
      return out.sort((a, b) => b.purchaseDate.getTime() - a.purchaseDate.getTime())
    },
  })
  const name = item.data ? String(item.data.name ?? 'Item') : 'Item'
  const hsn = item.data ? String(item.data.hsn_code ?? '').trim() : ''
  const rows = useMemo(() => q.data ?? [], [q.data])
  const data = useMemo(() => visibleLedgerPurchases(rows, from, to, search), [rows, from, to, search])
  const sum = useMemo(() => ledgerSummary(data, itemId, item.data ? name : undefined), [data, itemId, item.data, name])
  const lead = data[0] ?? null

  const applyChip = (c: LedgerDateChip) => {
    if (c === 'Custom') { setCf(toInput(from)); setCt(toInput(to)); setCustom(true); return }
    const r = chipRange(c); setChip(c); setFrom(r.from); setTo(r.to)
  }
  const applyCustom = () => {
    if (!cf || !ct) return
    let a = dOnly(fromInput(cf)), b = dOnly(fromInput(ct))
    if (a > b) [a, b] = [b, a]
    setChip('Custom'); setFrom(a); setTo(b); setCustom(false)
  }
  const reload = () => { void q.refetch(); void item.refetch() }
  const sharePdf = () => {
    if (!data.length) return
    setPdfBusy(true)
    try {
      downloadItemStatement(buildItemStatementPdf(bizName || 'Business', name, data, from, to), itemStatementFilename(name, to))
      toast.success('PDF download started')
    } catch (e) { toast.error(`Could not create PDF. ${errText(e, '')}`.trim()) } finally { setPdfBusy(false) }
  }
  const del = async (p: TradePurchase) => {
    if (!(await confirm({ title: 'Delete purchase?', message: `Remove ${p.humanId}?`, confirmLabel: 'Delete', danger: true }))) return
    try { await deleteTradePurchase(bid, p.id); invalidatePurchases(qc, bid); toast.success('Purchase deleted'); void q.refetch() } catch (e) { toast.error(errText(e, 'Could not delete. Try again.')) }
  }

  let body
  if (q.isLoading) body = <SkeletonList rows={4} />
  else if (q.isError) body = <ErrorState message={errText(q.error, 'Could not load ledger')} onRetry={reload} />
  else if (!data.length) body = (
    <div data-testid="item-ledger-empty"><EmptyState title={rows.length === 0 ? 'No trade purchases yet' : 'No matches'}
      message={rows.length === 0 ? 'No saved lines linked this catalog item in recent bills.' : 'Try different words or widen the period.'}
      action={<Button variant="secondary" onClick={() => void navigate(purchaseLink([itemId]))}>New purchase</Button>} /></div>
  )
  else body = (
    <div className="flex flex-col gap-3">
      {data.map((p) => {
        const st = statusOf(p)
        return (
          <article key={p.id} data-testid="ledger-purchase-card" className="rounded-2xl border border-border bg-card p-3">
            <button type="button" className="flex w-full items-start gap-2 text-left" onClick={() => void navigate(`/purchase/detail/${p.id}`)}>
              <span className="min-w-0 flex-1"><span className="block text-sm font-extrabold text-text">{p.humanId}</span><span className="block text-xs text-muted">{ymd.format(p.purchaseDate)}</span></span>
              <span className="shrink-0 text-base font-extrabold text-text">{inr(p.totalAmount)}</span>
            </button>
            {(p.supplierName ?? '').trim() && <p className="pt-1 text-sm text-body">{p.supplierName}</p>}
            <div className="mt-2 flex flex-col gap-1">
              {p.lines.map((ln, i) => {
                const kg = lineKgEstimate(ln)
                const buy = displayPurchaseRate(ln), sell = displaySellingRate(ln)
                const rate = [buy > 0 ? `₹${formatStockQtyNumber(buy)}/${purchaseRateSuffix(ln)}` : '', sell != null && sell > 0 ? `₹${formatStockQtyNumber(sell)}/${sellingRateSuffix(ln)}` : ''].filter(Boolean).join(' · ')
                const qty = formatLineQtyWeight(ln.qty, ln.unit, ln.kgPerUnit, kg > 0 ? kg : null)
                const mine = itemLineBelongsToCatalog(ln, itemId, name)
                return (
                  <div key={ln.id || i} className={clsx('rounded-lg bg-surface2 px-3 py-2', mine && 'ring-1 ring-primary/40')}>
                    <p className="text-sm font-bold text-text">{ln.itemName}</p>
                    {qty && <p className="text-xs text-body">{qty}</p>}
                    {rate && <p className="text-xs text-muted">{rate}</p>}
                    <p className="text-xs font-semibold text-text">Line {inr(reportLineAmountInr(ln))}</p>
                  </div>
                )
              })}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <span className="rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ color: PURCHASE_STATUS_COLOR[st], background: `${PURCHASE_STATUS_COLOR[st]}1f` }}>{PURCHASE_STATUS_LABEL[st]}</span>
              <span className="flex-1" />
              <button type="button" className="min-h-11 rounded-md px-2 text-sm font-semibold text-primary hover:bg-primary-soft" onClick={() => void navigate(`/purchase/detail/${p.id}`)}>Edit / View</button>
              <button type="button" className="min-h-11 rounded-md px-2 text-sm font-semibold text-error hover:bg-error-bg" onClick={() => void del(p)}>Delete</button>
            </div>
          </article>
        )
      })}
    </div>
  )

  return (
    <div className="mx-auto w-full max-w-3xl pb-6" data-testid="item-ledger-page">
      <header className="flex items-center gap-1">
        <button type="button" aria-label="Back" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={() => void navigate(-1)}><ArrowLeft className="size-5" /></button>
        <h1 className="min-w-0 flex-1 truncate text-lg font-extrabold text-text">Item ledger</h1>
        <button type="button" aria-label="Item details" title="Item details" className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={() => void navigate(`/catalog/item/${itemId}`)}><Pencil className="size-5" /></button>
        <button type="button" aria-label="Share statement PDF" title="Share statement PDF" disabled={q.isLoading || !data.length || pdfBusy} className="grid size-10 place-items-center rounded-full hover:bg-surface2 disabled:opacity-40" onClick={sharePdf}><FileText className="size-5" /></button>
        <button type="button" aria-label="Refresh" title="Refresh" disabled={q.isFetching} className="grid size-10 place-items-center rounded-full hover:bg-surface2 disabled:opacity-40" onClick={reload}><RefreshCw className="size-5" /></button>
      </header>
      {!q.isError && (
        <>
          <div className="mt-2 flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3"><Search className="size-4 text-muted" />
            <input aria-label="Search ledger" placeholder="Search invoice, item, supplier, date (e.g. Apr)…" value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-0 flex-1 bg-transparent text-sm text-text placeholder:text-muted focus:outline-none" /></div>
          <section data-testid="ledger-summary" className="mt-3 rounded-2xl border border-border bg-card p-4">
            <h2 data-testid="ledger-entity" className="text-lg font-extrabold text-text">{name}</h2>
            {hsn && <p className="text-xs text-muted">HSN: {hsn}</p>}
            {lead && <><Party label="Supplier" name={lead.supplierName} phone={lead.supplierPhone} /><Party label="Broker" name={lead.brokerName} phone={lead.brokerPhone} /></>}
            <p className="pt-2 text-xs text-muted">Period: {ymd.format(from)} – {ymd.format(to)}</p>
            <p className="pt-2 text-xs font-bold uppercase text-muted">Summary</p>
            <p data-testid="ledger-count" className="text-sm font-semibold text-text">{sum.count} purchase(s) in view · Bill total {inr(sum.total)}</p>
            {sum.unitsLine && <p data-testid="ledger-units" className="text-sm text-body">Units: {sum.unitsLine}</p>}
            {Math.abs(sum.profit) > 0.0001 && <p className="text-sm text-body">Line profit (est.) {inr(sum.profit)}</p>}
            <p data-testid="ledger-outstanding" className={clsx('text-sm font-semibold', sum.due > 0.5 ? 'text-warning' : 'text-muted')}>Outstanding (unpaid balance) {inr(sum.due)}</p>
          </section>
          <div className="my-3 flex flex-wrap gap-2">
            {LEDGER_DATE_CHIPS.map((c) => (
              <button key={c} type="button" aria-pressed={chip === c} onClick={() => applyChip(c)} className={clsx('min-h-11 rounded-full px-3.5 text-sm', chip === c ? 'bg-text font-extrabold text-white' : 'bg-surface2 font-semibold text-text')}>{c}</button>
            ))}
          </div>
        </>
      )}
      {body}
      <Sheet open={custom} onClose={() => setCustom(false)} title="Custom range" footer={<Button block disabled={!cf || !ct} onClick={applyCustom}>Apply</Button>}>
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm font-medium text-body">From<input type="date" value={cf} min="2020-01-01" onChange={(e) => setCf(e.target.value)} className="min-h-12 rounded-md border border-border bg-card px-3 text-text" /></label>
          <label className="flex flex-col gap-1 text-sm font-medium text-body">To<input type="date" value={ct} onChange={(e) => setCt(e.target.value)} className="min-h-12 rounded-md border border-border bg-card px-3 text-text" /></label>
        </div>
      </Sheet>
    </div>
  )
}
