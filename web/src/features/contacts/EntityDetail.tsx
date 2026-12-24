/** Ports of supplier_detail_page.dart and broker_detail_page.dart (core flow). */
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Pencil, Phone, Plus } from '@/ui/icons'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useBusinessId } from '@/auth/session'
import { chipRange, LEDGER_DATE_CHIPS, type LedgerDateChip, visibleLedgerPurchases } from '@/features/item/itemLedger'
import { Button, Chip, EmptyState, ErrorState, formatDate, formatMoney, HeaderAction, ListCard, PageHeader, RowText, SearchField, SectionTitle, SkeletonList, StatStrip } from '@/ui'
import { BackBtn } from './BackBtn'
import { EditSheet } from './ContactForms'
import { avatarColor, brokerCommissionLabel, brokerLinkedSuppliers, brokerMetrics, fmtKg, getBroker, getSupplier, initials, isActiveBill, ledgerContainerHints, ledgerMoneyKgTotals, listEntityPurchases, type Obj } from './contactsApi'

const s = (v: unknown) => (v == null ? '' : String(v))
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const Fact = ({ label, value }: { label: string; value: string }) => <div className="flex items-baseline justify-between gap-3 py-2 text-sm"><dt className="shrink-0 text-muted">{label}</dt><dd className="min-w-0 text-right font-semibold break-words text-text">{value}</dd></div>
const NavRow = ({ to, children }: { to: string; children: string }) => <li><Link to={to} className="flex min-h-12 items-center gap-2 px-4 text-[15px] font-semibold text-text hover:bg-surface2 active:bg-surface2"><span className="min-w-0 flex-1">{children}</span><ChevronRight className="size-4 shrink-0 text-muted" /></Link></li>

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
    <div data-testid={`${kind}-detail-page`} className="mx-auto max-w-5xl">
      <PageHeader title={name} back={<BackBtn to="/contacts" />} actions={<HeaderAction variant="secondary" className="max-tablet:border-0 max-tablet:shadow-none" label="Edit" icon={<Pencil className="size-4" />} onClick={() => setEdit(true)} />} />
      <div className="grid gap-4 desktop:grid-cols-[minmax(0,1fr)_300px] desktop:items-start">
        <aside className="space-y-3 desktop:order-2">
          <section className="rounded-2xl border border-border bg-card p-4">
            <div className="flex items-center gap-3">
              <span className="grid size-12 shrink-0 place-items-center rounded-full font-bold text-white" style={{ background: avatarColor(name) }}>{initials(name)}</span>
              <RowText wrap title={name} sub={s(sup.location)} />
            </div>
            <div className="mt-3 flex gap-2">
              {phone && <a href={`tel:${phone.replace(/\s/g, '')}`} aria-label={`Call ${phone}`} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary-soft tablet:max-w-48 px-3 text-[15px] font-bold text-primary active:opacity-80"><Phone className="size-4" />Call</a>}
              <Button small className="flex-1 px-3 whitespace-nowrap tablet:hidden" icon={<Plus className="size-4" />} onClick={() => nav('/purchase/new')}>New purchase</Button>
            </div>
            <dl className="mt-2 divide-y divide-border">
              {phone && <Fact label="Phone" value={phone} />}
              {kind === 'supplier' && (s(sup.gst_number) || s(sup.gstin)) && <Fact label="GST" value={s(sup.gst_number) || s(sup.gstin)} />}
              {kind === 'broker' && brokerCommissionLabel(sup) && <Fact label={s(sup.commission_type) === 'flat' ? 'Commission (fixed)' : 'Commission (% of deal)'} value={brokerCommissionLabel(sup)} />}
              {lastBuy && <Fact label="Last buy" value={formatDate(lastBuy.toISOString())} />}
            </dl>
          </section>
          <ListCard>
            <NavRow to={`/${kind}/${id}/ledger`}>Full ledger and statement</NavRow>
            {kind === 'supplier' && s(sup.broker_id) && <NavRow to={`/broker/${s(sup.broker_id)}`}>Linked broker</NavRow>}
          </ListCard>
        </aside>
        <div className="min-w-0">
          <div className="chip-row mb-3" role="group" aria-label="Date range">
            {LEDGER_DATE_CHIPS.filter((c) => c !== 'Custom').map((c) => <Chip key={c} selected={chip === c} onClick={() => setChip(c)}>{c}</Chip>)}
          </div>
          <StatStrip data-testid="entity-stats" items={[
            { label: 'Bills', value: st.bills }, { label: 'Total amount', value: formatMoney(st.spend) },
            { label: 'Unpaid', value: formatMoney(st.unpaid), tone: st.unpaid > 0 ? 'text-warning' : undefined }, { label: 'Weight', value: fmtKg(st.kg) },
          ]} />
          {extras && <p className="mt-1.5 px-1 text-sm text-muted">{extras}</p>}
          {kind === 'broker' && (
            <>
              <StatStrip className="mt-3" data-testid="broker-metrics" items={[
                { label: 'Deals', value: Number(m.deals ?? 0) }, { label: 'Commission', value: `₹${tc.toFixed(0)}` },
                { label: 'Linked profit', value: `₹${tp.toFixed(0)}` }, { label: 'Net (profit − comm.)', value: `₹${(tp - tc).toFixed(0)}` },
              ]} />
              <SectionTitle>Suppliers on your bills</SectionTitle>
              {(linked.data ?? []).length === 0 ? <p className="text-sm text-muted">No linked suppliers.</p> : (
                <ListCard>{(linked.data ?? []).map((r) => (
                  <li key={s(r.id)}><Link to={`/supplier/${s(r.id)}`} className="flex min-h-14 items-center gap-2 px-4 py-2 hover:bg-surface2" data-testid="linked-supplier"><RowText title={s(r.name)} sub={s(r.phone)} /><ChevronRight className="size-4 shrink-0 text-muted" /></Link></li>))}</ListCard>)}
            </>
          )}
          <SectionTitle>Purchase history</SectionTitle>
          {(inRange.length > 0 || text) && <SearchField className="mb-3" label="Search purchases" value={text} onChange={setText} placeholder="Search by invoice, item…" />}
          {trades.isLoading ? <SkeletonList rows={4} /> : shown.length === 0
            ? <EmptyState title={text.trim() ? 'No matches' : 'No purchases in this period'} message={text.trim() ? 'Try another word, or clear search.' : 'Pick a longer period, or add a purchase.'} action={text.trim() ? undefined : <Button onClick={() => nav('/purchase/new')}>Add purchase</Button>} />
            : (
              <ListCard data-testid="entity-purchases">
                {shown.map((p) => (
                  <li key={p.id}><Link to={`/purchase/detail/${p.id}`} data-testid="entity-purchase-row" className="flex min-h-16 items-center gap-3 px-4 py-2.5 hover:bg-surface2 active:bg-surface2">
                    <RowText wrap title={p.lines.map((l) => l.itemName).join(', ') || p.humanId} sub={`${p.humanId} · ${formatDate(p.purchaseDate.toISOString())}`} />
                    <span className="shrink-0 text-right"><span className="block font-bold text-text">{formatMoney(p.totalAmount)}</span>{p.remaining > 0 && <span className="block text-sm font-semibold text-warning">Due {formatMoney(p.remaining)}</span>}</span>
                  </Link></li>))}
              </ListCard>)}
        </div>
      </div>
      <EditSheet open={edit} kind={kind} item={sup} onClose={() => { setEdit(false); void ent.refetch() }} />
    </div>
  )
}
export const SupplierDetailPage = () => <Entity kind="supplier" />
export const BrokerDetailPage = () => <Entity kind="broker" />
