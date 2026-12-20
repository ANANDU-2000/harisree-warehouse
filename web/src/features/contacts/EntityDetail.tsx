/** Ports of supplier_detail_page.dart and broker_detail_page.dart (core flow). */
import { useQuery } from '@tanstack/react-query'
import { Pencil, Phone } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useBusinessId } from '@/auth/session'
import { chipRange, LEDGER_DATE_CHIPS, type LedgerDateChip, visibleLedgerPurchases } from '@/features/item/itemLedger'
import { Button, Card, Chip, EmptyState, ErrorState, formatDate, formatMoney, Input, PageHeader, SkeletonList } from '@/ui'
import { BackBtn } from './BackBtn'
import { EditSheet } from './ContactForms'
import { brokerCommissionLabel, brokerLinkedSuppliers, brokerMetrics, fmtKg, getBroker, getSupplier, isActiveBill, ledgerContainerHints, ledgerMoneyKgTotals, listEntityPurchases, type Obj } from './contactsApi'

const s = (v: unknown) => (v == null ? '' : String(v))
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const Stat = ({ label, value }: { label: string; value: string }) => <div className="min-w-[8rem] flex-1"><div className="text-sm text-muted">{label}</div><div className="whitespace-nowrap font-bold">{value}</div></div>

function Entity({ kind }: { kind: 'supplier' | 'broker' }) {
  const bid = useBusinessId()
  const nav = useNavigate()
  const { supplierId, brokerId } = useParams()
  const id = (kind === 'supplier' ? supplierId : brokerId) ?? ''
  const [chip, setChip] = useState<LedgerDateChip>('3 Months')
  const [text, setText] = useState('')
  const [edit, setEdit] = useState(false)
  const { from, to } = chipRange(chip)

  const ent = useQuery({ queryKey: ['contacts', bid, kind, id], enabled: !!bid && !!id, queryFn: ({ signal }) => (kind === 'supplier' ? getSupplier(bid, id, signal) : getBroker(bid, id, signal)) })
  const trades = useQuery({ queryKey: ['contacts', bid, kind, id, 'purchases'], enabled: !!bid && !!id, queryFn: ({ signal }) => listEntityPurchases(bid, kind, id, signal) })
  const metrics = useQuery({ queryKey: ['contacts', bid, 'broker', id, 'metrics', ymd(from), ymd(to)], enabled: kind === 'broker' && !!bid && !!id, queryFn: ({ signal }) => brokerMetrics(bid, id, ymd(from), ymd(to), signal) })
  const linked = useQuery({ queryKey: ['contacts', bid, 'broker', id, 'linked'], enabled: kind === 'broker' && !!bid && !!id, queryFn: ({ signal }) => brokerLinkedSuppliers(bid, id, signal) })
  const sup = ent.data

  const inRange = useMemo(() => visibleLedgerPurchases(trades.data ?? [], from, to, '').sort((a, b) => b.purchaseDate.getTime() - a.purchaseDate.getTime()), [trades.data, from, to])
  const shown = useMemo(() => visibleLedgerPurchases(inRange, from, to, text), [inRange, from, to, text])
  const st = ledgerMoneyKgTotals(inRange, isActiveBill)
  const ct = ledgerContainerHints(inRange, isActiveBill)

  if (ent.isLoading) return <SkeletonList rows={5} />
  if (ent.isError || !sup) return <ErrorState message={kind === 'supplier' ? 'Could not load supplier' : 'Could not load broker'} onRetry={() => void ent.refetch()} />
  const name = s(sup.name) || (kind === 'supplier' ? 'Supplier' : 'Broker')
  const phone = s(sup.phone)
  const lastBuy = inRange.find((p) => isActiveBill(p))?.purchaseDate
  const m = (metrics.data ?? {}) as Obj
  const tp = Number(m.total_profit ?? 0), tc = Number(m.total_commission ?? 0)
  const extras = [ct.bags > 0 ? `${ct.bags} bags` : '', ct.boxes > 0 ? `${ct.boxes} boxes` : '', ct.tins > 0 ? `${ct.tins} tins` : ''].filter(Boolean).join(' · ')

  return (
    <div data-testid={`${kind}-detail-page`}>
      <PageHeader title={name} back={<BackBtn to="/contacts" />} actions={<>
        <Button small variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEdit(true)}>Edit</Button>
        <Button small onClick={() => nav('/purchase/new')}>New purchase</Button>
      </>} />
      <Card className="mb-3 space-y-2 p-3.5">
        {s(sup.location) && <div className="text-body">{s(sup.location)}</div>}
        {phone && <a href={`tel:${phone.replace(/\s/g, '')}`} className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary"><Phone className="size-4" />Tap to call {phone}</a>}
        {kind === 'supplier' && (s(sup.gst_number) || s(sup.gstin)) && <div className="text-body">GST {s(sup.gst_number) || s(sup.gstin)}</div>}
        {kind === 'broker' && brokerCommissionLabel(sup) && <div className="text-body">{s(sup.commission_type) === 'flat' ? '₹ Fixed' : '% of deal'} · {brokerCommissionLabel(sup)}</div>}
        {lastBuy && <div className="text-body">Last buy {formatDate(lastBuy.toISOString())}</div>}
      </Card>
      {kind === 'supplier' && s(sup.broker_id) && (
        <Link to={`/broker/${s(sup.broker_id)}`} className="mb-3 block"><Card className="p-3.5 font-semibold">Linked broker →</Card></Link>
      )}
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Date range">
        {LEDGER_DATE_CHIPS.filter((c) => c !== 'Custom').map((c) => <Chip key={c} selected={chip === c} onClick={() => setChip(c)}>{c}</Chip>)}
      </div>
      <Card className="mb-3 flex flex-wrap gap-3 p-3.5" data-testid="entity-stats">
        <Stat label="Bills" value={String(st.bills)} />
        <Stat label="Total amount" value={formatMoney(st.spend)} />
        <Stat label="Unpaid" value={formatMoney(st.unpaid)} />
        <Stat label="Weight" value={fmtKg(st.kg)} />
        {extras && <div className="w-full text-body">{extras}</div>}
      </Card>
      {kind === 'broker' && (
        <>
          <Card className="mb-3 flex flex-wrap gap-3 p-3.5" data-testid="broker-metrics">
            <Stat label="Deals" value={String(Number(m.deals ?? 0))} />
            <Stat label="Commission" value={`₹${tc.toFixed(0)}`} />
            <Stat label="Linked profit" value={`₹${tp.toFixed(0)}`} />
            <Stat label="Net (profit − comm.)" value={`₹${(tp - tc).toFixed(0)}`} />
          </Card>
          <section className="mb-3"><h2 className="mb-1.5 font-extrabold">Suppliers on your bills</h2>
            {(linked.data ?? []).length === 0 ? <p className="text-body">No linked suppliers.</p> : (linked.data ?? []).map((r) => (
              <Link key={s(r.id)} to={`/supplier/${s(r.id)}`} className="block py-2 font-semibold" data-testid="linked-supplier">{s(r.name)}<span className="block font-normal text-body">{s(r.phone)}</span></Link>))}
          </section>
        </>
      )}
      <div className="mb-3"><Input label="Search purchases" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by invoice, item…" /></div>
      <h2 className="mb-1.5 font-extrabold">Purchase history</h2>
      {trades.isLoading ? <SkeletonList rows={4} /> : shown.length === 0
        ? <EmptyState title={kind === 'supplier' ? 'No trade purchases in this view' : 'No PUR bills in this range'} action={<Button onClick={() => nav('/purchase/new')}>{kind === 'supplier' ? 'Add purchase' : 'New purchase'}</Button>} />
        : (
          <ul className="space-y-2" data-testid="entity-purchases">
            {shown.map((p) => (
              <li key={p.id}><Link to={`/purchase/detail/${p.id}`} data-testid="entity-purchase-row"><Card className="p-3">
                <span className="block font-extrabold">{p.humanId} · {formatDate(p.purchaseDate.toISOString())}</span>
                <span className="block text-body">{p.lines.map((l) => l.itemName).join(', ')}</span>
                <span className="block text-body">{formatMoney(p.totalAmount)}{p.remaining > 0 ? ` · Due ${formatMoney(p.remaining)}` : ''}</span>
              </Card></Link></li>))}
          </ul>)}
      <Link to={`/${kind}/${id}/ledger`} className="mt-3 block"><Card className="p-3.5 font-semibold">Full PUR ledger &amp; statement →</Card></Link>
      <EditSheet open={edit} kind={kind} item={sup} onClose={() => { setEdit(false); void ent.refetch() }} />
    </div>
  )
}
export const SupplierDetailPage = () => <Entity kind="supplier" />
export const BrokerDetailPage = () => <Entity kind="broker" />
