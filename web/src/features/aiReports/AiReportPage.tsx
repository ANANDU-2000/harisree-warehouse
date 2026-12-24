/** /reports/ai: last day / week / month in plain words. Figures come from the database; AI only writes the wording. */
import { useQuery } from '@tanstack/react-query'
import { Sparkles } from '@/ui/icons'
import { useNavigate, useSearchParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, Chip, ErrorState, PageHeader, SkeletonList, StatusBadge, formatMoney } from '@/ui'

type Period = 'day' | 'week' | 'month'
interface Facts {
  label: string
  purchases: { deals: number; total: number }
  change_percent: number | null
  top_items: { name: string; total: number }[]
  top_suppliers: { name: string; total: number }[]
  sales?: { bills: number; total: number; paid: number; due: number; profit: number; top_items: { name: string; qty: number; total: number }[] }
  sales_previous?: { total: number }
  pending_deliveries: number
  low_stock: { count: number; items: string[]; unavailable?: boolean }
}
interface Report { headline: string; summary: string; actions: string[]; ai_written: boolean; facts: Facts }

const TABS: { id: Period; label: string }[] = [{ id: 'day', label: 'Yesterday' }, { id: 'week', label: 'Last week' }, { id: 'month', label: 'Last month' }]
const isPeriod = (v: string | null): v is Period => v === 'day' || v === 'week' || v === 'month'

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="text-xl font-bold text-text">{value}</p>
      {sub && <p className="text-sm text-muted">{sub}</p>}
    </Card>
  )
}

function Ranked({ title, rows }: { title: string; rows: { name: string; total: number }[] }) {
  if (!rows.length) return null
  return (
    <Card className="p-4">
      <h2 className="pb-2 text-base font-bold text-text">{title}</h2>
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center justify-between gap-3 py-2 text-base">
            <span className="min-w-0 truncate text-text">{r.name}</span>
            <span className="shrink-0 font-semibold text-text">{formatMoney(r.total)}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export default function AiReportPage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const period: Period = isPeriod(sp.get('period')) ? (sp.get('period') as Period) : 'week'
  const q = useQuery({
    queryKey: ['ai-report', bid, period],
    enabled: !!bid,
    staleTime: 5 * 60_000,
    queryFn: ({ signal }) => api<Report>(bizPath(bid, '/reports/ai-report'), { query: { period }, signal, timeoutMs: 60_000 }),
  })
  const r = q.data
  const f = r?.facts

  return (
    <div data-testid="ai-report-page" className="space-y-4 pb-36">
      <PageHeader title="AI report" subtitle={f ? f.label : 'Your business in plain words'} />
      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Report period">
        {TABS.map((t) => (
          <Chip key={t.id} selected={period === t.id} onClick={() => setSp({ period: t.id }, { replace: true })}>{t.label}</Chip>
        ))}
      </div>

      {q.isLoading ? <SkeletonList rows={4} /> : q.isError ? <ErrorState message={friendlyApiError(q.error)} onRetry={() => void q.refetch()} /> : r && f && (
        <>
          <Card className="space-y-3 p-4">
            <div className="flex items-start gap-2">
              <Sparkles className="mt-1 size-5 shrink-0 text-primary" />
              <h2 className="min-w-0 flex-1 text-lg font-bold text-text" data-testid="ai-report-headline">{r.headline}</h2>
            </div>
            <p className="text-base text-body" data-testid="ai-report-summary">{r.summary}</p>
            {r.actions.length > 0 && (
              <div>
                <p className="pb-1 text-sm font-semibold text-muted">What to do next</p>
                <ul className="list-disc space-y-1 pl-5 text-base text-text">{r.actions.map((a) => <li key={a}>{a}</li>)}</ul>
              </div>
            )}
            <StatusBadge tone={r.ai_written ? 'info' : 'neutral'}>{r.ai_written ? 'Written by AI from your data' : 'Summary from your data'}</StatusBadge>
          </Card>

          {f.sales && (
            <div className="grid grid-cols-2 gap-3" data-testid="ai-report-sales">
              <Tile label="Sales" value={formatMoney(f.sales.total)} sub={`${f.sales.bills} bill${f.sales.bills === 1 ? '' : 's'}`} />
              <Tile label="To collect" value={formatMoney(f.sales.due)} sub={`Received ${formatMoney(f.sales.paid)}`} />
              {f.sales.profit !== 0 && <Tile label="Est. profit" value={formatMoney(f.sales.profit)} />}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Tile label="Purchases" value={formatMoney(f.purchases.total)} sub={`${f.purchases.deals} deal${f.purchases.deals === 1 ? '' : 's'}${f.change_percent == null ? '' : ` · ${f.change_percent >= 0 ? '+' : ''}${f.change_percent}%`}`} />
            <Tile label="Pending deliveries" value={String(f.pending_deliveries)} />
            <Tile label="Low on stock" value={f.low_stock.unavailable ? '—' : String(f.low_stock.count)} sub={f.low_stock.items.slice(0, 2).join(', ')} />
          </div>
          <Button variant="secondary" onClick={() => nav('/stock/low-stock')} className="min-h-12 w-full tablet:w-auto tablet:self-start">See low stock</Button>
          <Ranked title="Best sellers" rows={(f.sales?.top_items ?? []).map((t) => ({ name: t.name, total: t.total }))} />
          <Ranked title="Top items bought" rows={f.top_items} />
          <Ranked title="Top suppliers" rows={f.top_suppliers} />
        </>
      )}
    </div>
  )
}
