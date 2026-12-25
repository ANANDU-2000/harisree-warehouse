/** Ports of supplier_ledger_page.dart and broker_history_page.dart (line-level ledger per party). */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileDown, MoreVertical, RefreshCw } from '@/ui/icons'
import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { useBusinessId, useSession } from '@/auth/session'
import { downloadBlob } from '@/features/purchase/pdf/purchasePdf'
import { buildBrokerStatementPdf, buildSupplierStatementPdf, statementRange } from './statementPdf'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { deleteTradePurchase } from '@/features/purchase/api'
import { invalidatePurchases } from '@/features/purchase/queries'
import type { TradePurchase } from '@/features/purchase/domain/tradePurchase'
import { Button, confirm, EmptyState, ErrorState, formatDate, formatMoney, HeaderAction, ListCard, PageHeader, RowText, SearchField, Sheet, SkeletonList, toast } from '@/ui'
import { BackBtn } from './BackBtn'
import { getBroker, getSupplier, isActiveBill, listEntityPurchases } from './contactsApi'

interface Row { key: string; p: TradePurchase; item: string; qty: string; rate: string; amount: number }
const PAGE = 40
export function buildLedgerRows(purchases: TradePurchase[]): Row[] {
  return purchases.filter(isActiveBill).flatMap((p) => p.lines.map((l, i) => ({
    key: `${p.id}:${i}`, p, item: l.itemName,
    qty: `${l.qty} ${l.unit}`.trim(),
    rate: l.purchaseRate != null ? formatMoney(l.purchaseRate) : '',
    amount: l.lineTotal ?? l.lineLandingGross ?? l.qty * l.landingCost,
  })))
}
export function filterLedgerRows(rows: Row[], q: string): Row[] {
  const t = q.trim().toLowerCase()
  return t ? rows.filter((r) => [r.item, r.p.humanId, r.p.invoiceNumber, r.p.supplierName, r.p.brokerName, r.p.id].some((v) => (v ?? '').toLowerCase().includes(t))) : rows
}

export function EntityLedgerPage({ kind }: { kind: 'supplier' | 'broker' }) {
  const { supplierId, brokerId } = useParams()
  const id = (kind === 'supplier' ? supplierId : brokerId) ?? ''
  const bid = useBusinessId()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [menu, setMenu] = useState<Row | null>(null)
  const head = useQuery({ queryKey: ['contacts', bid, kind, id], enabled: !!bid && !!id, queryFn: ({ signal }) => (kind === 'supplier' ? getSupplier(bid, id, signal) : getBroker(bid, id, signal)) })
  const data = useQuery({ queryKey: ['ledger', bid, kind, id], enabled: !!bid && !!id, queryFn: ({ signal }) => listEntityPurchases(bid, kind, id, signal) })
  const rows = useMemo(() => buildLedgerRows(data.data ?? []), [data.data])
  const vis = useMemo(() => filterLedgerRows(rows, q), [rows, q])
  const deals = new Set(vis.map((r) => r.p.id)).size
  const amount = vis.reduce((a, r) => a + r.amount, 0)
  const del = async (r: Row) => {
    setMenu(null)
    if (!(await confirm({ title: 'Delete purchase?', message: `Remove bill ${r.p.humanId || r.p.id}?`, confirmLabel: 'Delete', danger: true }))) return
    try { await deleteTradePurchase(bid, r.p.id); invalidatePurchases(qc, bid); void qc.invalidateQueries({ queryKey: ['ledger', bid, kind, id] }); toast.success('Deleted') } catch (e) { toast.error(friendlyApiError(e)) }
  }
  const biz = useSession((s) => s.business)
  const statement = () => {
    const active = [...new Map(vis.map((r) => [r.p.id, r.p])).values()]
    if (!active.length) { toast.error('No purchases to put in a statement.'); return }
    try {
      const { from, to } = statementRange(active)
      const party = { name: String(head.data?.name ?? head.data?.display_name ?? '').trim() || (kind === 'supplier' ? 'Supplier' : 'Broker'), phone: String(head.data?.phone ?? head.data?.mobile ?? '').trim(), address: String(head.data?.address ?? '').trim(), gst: String(head.data?.gst_number ?? head.data?.gst ?? '').trim() }
      const { doc, filename } = (kind === 'supplier' ? buildSupplierStatementPdf : buildBrokerStatementPdf)(biz, party, active, from, to)
      downloadBlob(doc.output('blob'), filename)
      toast.success('Statement PDF downloaded')
    } catch (e) { toast.error(`Could not create PDF. ${friendlyApiError(e)}`) }
  }
  const name = String(head.data?.name ?? head.data?.display_name ?? '').trim()
  const phone = String(head.data?.phone ?? head.data?.mobile ?? '').trim()
  return (
    <div data-testid={`${kind}-ledger-page`} className="mx-auto max-w-4xl">
      <PageHeader title={kind === 'supplier' ? 'Supplier ledger' : 'Broker history'} back={<BackBtn to={`/${kind}/${id}`} />}
        actions={<><HeaderAction variant="ghost" label="Refresh" icon={<RefreshCw className="size-5" />} onClick={() => void data.refetch()} /><HeaderAction variant="secondary" className="max-tablet:border-0 max-tablet:shadow-none" label="Statement PDF" icon={<FileDown className="size-5" />} onClick={statement} /></>} />
      {(name || phone) && <div className="mb-3"><RowText wrap title={name} sub={phone} /></div>}
      <SearchField label="Search ledger" value={q} onChange={(v) => { setQ(v); setShown(PAGE) }} placeholder={kind === 'supplier' ? 'Search item, invoice (PUR-…), id…' : 'Search item, supplier, invoice (PUR-…), id…'} />
      <p className="my-3 flex justify-between gap-4 px-1 text-sm font-semibold text-body" data-testid="ledger-metrics"><span>Deals (filtered) {deals}</span><span>Amount {formatMoney(amount)}</span></p>
      {data.isLoading ? <SkeletonList rows={6} /> : data.isError ? <ErrorState message="Could not load ledger" onRetry={() => void data.refetch()} />
        : vis.length === 0 ? <EmptyState title={q.trim() ? 'No matches' : kind === 'broker' ? 'No broker purchases in this period' : 'No trade purchases yet'} message={q.trim() ? 'Try a different search.' : 'Purchases will appear here.'} action={q.trim() ? <Button onClick={() => setQ('')}>Clear search</Button> : <Button onClick={() => nav('/purchase/new')}>New purchase</Button>} />
        : <>
          <ListCard>{vis.slice(0, shown).map((r) => (
            <li key={r.key} data-testid="ledger-row" className="flex items-center pr-1">
              <button className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 text-left active:opacity-70" onClick={() => nav(`/purchase/detail/${r.p.id}`)}>
                <RowText wrap title={r.item} sub={<>{r.qty}{r.rate ? ` · ${r.rate}` : ''}<span className="block">{r.p.humanId} · <span className="whitespace-nowrap">{formatDate(r.p.purchaseDate.toISOString())}</span></span>{kind === 'broker' && r.p.supplierName ? <span className="block">{r.p.supplierName}</span> : ''}</>} />
                <span className="shrink-0 font-bold text-text">{formatMoney(r.amount)}</span>
              </button>
              <button type="button" aria-label={`Actions for ${r.item}`} className="grid size-11 shrink-0 place-items-center text-muted" onClick={() => setMenu(r)}><MoreVertical className="size-5" /></button>
            </li>))}</ListCard>
          {vis.length > shown && <div className="mt-3"><Button block variant="secondary" onClick={() => setShown((n) => n + PAGE)}>Load more</Button></div>}
        </>}
      <Sheet open={!!menu} onClose={() => setMenu(null)} title="Purchase actions">
        <div className="flex flex-col gap-2"><Button variant="secondary" onClick={() => { const r = menu; setMenu(null); if (r) nav(`/purchase/edit/${r.p.id}`) }}>Edit</Button><Button variant="danger" onClick={() => menu && void del(menu)}>Delete</Button></div>
      </Sheet>
    </div>
  )
}
export const SupplierLedgerPage = () => <EntityLedgerPage kind="supplier" />
export const BrokerLedgerPage = () => <EntityLedgerPage kind="broker" />

/** Port of category_items_page.dart (/contacts/category?name=). */
import { Navigate, useSearchParams } from 'react-router'
import { api, bizPath } from '@/api/client'
const dstr = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export function CategoryItemsPage() {
  const [sp] = useSearchParams()
  const name = sp.get('name') ?? ''
  const bid = useBusinessId()
  const nav = useNavigate()
  const to = new Date(); const from = new Date(); from.setDate(from.getDate() - 90)
  const q = useQuery({ queryKey: ['contacts', bid, 'category-items', name], enabled: !!bid, queryFn: ({ signal }) => api<Record<string, unknown>[]>(bizPath(bid, '/contacts/category-items'), { signal, query: { category: name, from: dstr(from), to: dstr(to) } }) })
  const rows = q.data ?? []
  if (!name) return <Navigate to="/contacts" replace />
  return (
    <div data-testid="category-items-page" className="mx-auto max-w-4xl">
      <PageHeader title={name || 'Category'} back={<BackBtn to="/contacts" />} />
      {q.isLoading ? <SkeletonList rows={6} /> : q.isError ? <ErrorState message="Could not load category items" onRetry={() => void q.refetch()} />
        : rows.length === 0 ? <EmptyState title="No line items in this period" message="No purchase lines in this category for the last 90 days." action={<Button onClick={() => nav('/contacts')}>Back to Contacts</Button>} />
        : <ListCard>{rows.map((r, i) => {
          const cid = String(r.catalog_item_id ?? '').trim(); const nm = String(r.item_name ?? '—')
          return (<li key={i} data-testid="category-item-row"><button className="flex min-h-14 w-full items-center px-4 py-2.5 text-left hover:bg-surface2 active:bg-surface2" onClick={() => nav(cid ? `/catalog/item/${cid}/ledger` : `/search?q=${encodeURIComponent(nm)}`)}><RowText title={nm} sub={`Lines: ${Number(r.line_count ?? 0)} · Qty: ${Number(r.total_qty ?? 0).toFixed(2)} · Profit: ${Number(r.total_profit ?? 0).toFixed(2)}`} /></button></li>)
        })}</ListCard>}
    </div>
  )
}
