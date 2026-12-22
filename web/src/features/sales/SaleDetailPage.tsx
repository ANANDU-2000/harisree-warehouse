/** /sales/:id: one bill, with payments and (for owner, admin, manager) void. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft } from '@/ui/icons'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, ErrorState, Input, PageHeader, Select, SkeletonList, StatusBadge, confirm, formatDate, formatDateTime, formatMoney, formatQty, toast } from '@/ui'
import { PAYMENT_MODES, saleErrorText, type Sale } from './salesApi'

export default function SaleDetailPage() {
  const bid = useBusinessId()
  const { id = '' } = useParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [amount, setAmount] = useState('')
  const [mode, setMode] = useState('cash')
  const q = useQuery({ queryKey: ['sale', bid, id], enabled: !!bid && !!id, queryFn: ({ signal }) => api<Sale>(bizPath(bid, `/sales/${id}`), { signal }) })
  const done = (s: Sale) => { qc.setQueryData(['sale', bid, id], s); void qc.invalidateQueries({ queryKey: ['sales', bid] }); void qc.invalidateQueries({ queryKey: ['stock'] }) }
  const pay = useMutation({
    mutationFn: () => api<Sale>(bizPath(bid, `/sales/${id}/payments`), { method: 'POST', body: { amount, mode } }),
    onSuccess: (s) => { done(s); setAmount(''); toast.success('Payment recorded') },
    onError: (e) => toast.error(saleErrorText(e)),
  })
  const voidIt = useMutation({
    mutationFn: (reason: string) => api<Sale>(bizPath(bid, `/sales/${id}/void`), { method: 'POST', body: { reason } }),
    onSuccess: (s) => { done(s); toast.success('Bill voided and stock put back') },
    onError: (e) => toast.error(saleErrorText(e)),
  })
  const s = q.data
  const askVoid = async () => {
    if (!(await confirm({ title: 'Void this bill?', message: 'The items go back into stock. This cannot be undone.', confirmLabel: 'Void bill', danger: true }))) return
    voidIt.mutate('Voided from the app')
  }

  return (
    <div data-testid="sale-detail" className="mx-auto max-w-3xl space-y-3 pb-8">
      <PageHeader title={s?.bill_number ?? 'Bill'} subtitle={s ? `${s.customer_name || 'Walk-in customer'} · ${formatDate(s.sale_date)}` : undefined} back={<Button variant="ghost" onClick={() => nav('/sales')} aria-label="Back" className="min-h-12"><ChevronLeft className="size-5" /></Button>} />
      {q.isLoading ? <SkeletonList rows={4} /> : q.isError || !s ? <ErrorState message={friendlyApiError(q.error)} onRetry={() => void q.refetch()} /> : (
        <>
          <div className="flex gap-2">
            {s.status === 'void' ? <StatusBadge tone="error">Void</StatusBadge> : Number(s.balance) > 0 ? <StatusBadge tone="warning">Due {formatMoney(s.balance)}</StatusBadge> : <StatusBadge tone="success">Paid</StatusBadge>}
          </div>
          <Card className="divide-y divide-border">
            {s.lines.map((l) => (
              <div key={l.id} className="flex items-start justify-between gap-3 p-3">
                <div className="min-w-0"><p className="text-base font-semibold text-text">{l.item_name}</p><p className="text-sm text-muted">{formatQty(l.qty)} {l.unit ?? ''} × {formatMoney(l.rate)}{Number(l.tax_percent) ? ` + ${l.tax_percent}% tax` : ''}</p></div>
                <p className="shrink-0 text-base font-semibold">{formatMoney(l.line_total)}</p>
              </div>
            ))}
            <div className="space-y-1 p-3 text-base">
              <Row k="Subtotal" v={formatMoney(s.subtotal)} />
              {Number(s.tax_total) > 0 && <Row k="Tax" v={formatMoney(s.tax_total)} />}
              {Number(s.discount) > 0 && <Row k="Discount" v={`− ${formatMoney(s.discount)}`} />}
              <Row k="Total" v={formatMoney(s.total)} bold />
              <Row k="Paid" v={formatMoney(s.paid_amount)} />
              <Row k="Balance" v={formatMoney(s.balance)} bold />
            </div>
          </Card>
          {s.payments.length > 0 && (
            <Card className="p-3"><h2 className="pb-1 text-base font-bold">Payments</h2>
              {s.payments.map((p) => <Row key={p.id} k={`${formatDateTime(p.paid_at)}${p.mode ? ` · ${p.mode}` : ''}`} v={formatMoney(p.amount)} />)}
            </Card>
          )}
          {s.status === 'void' && <p className="text-base text-muted">Voided: {s.void_reason}</p>}
          {s.status === 'active' && Number(s.balance) > 0 && (
            <Card className="space-y-3 p-3">
              <h2 className="text-base font-bold">Record a payment</h2>
              <Input label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} hint={`Balance ${formatMoney(s.balance)}`} />
              <Select label="Paid by" value={mode} onChange={(e) => setMode(e.target.value)} options={PAYMENT_MODES.filter((m) => m.value !== 'credit')} />
              <Button onClick={() => pay.mutate()} disabled={!Number(amount) || pay.isPending} className="min-h-12 w-full">{pay.isPending ? 'Saving…' : 'Save payment'}</Button>
            </Card>
          )}
          {s.status === 'active' && <Button variant="danger" onClick={() => void askVoid()} disabled={voidIt.isPending} className="min-h-12 w-full">Void bill</Button>}
        </>
      )}
    </div>
  )
}
const Row = ({ k, v, bold }: { k: string; v: string; bold?: boolean }) => (
  <div className={`flex justify-between gap-3 text-sm ${bold ? 'font-bold text-text' : 'text-body'}`}><span>{k}</span><span>{v}</span></div>
)
