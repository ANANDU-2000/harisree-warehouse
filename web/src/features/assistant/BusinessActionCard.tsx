/** Structured answers for read tools. Values come from the backend as they are; nothing is added up or recalculated here. */
import { Link } from 'react-router'
import { Chip, formatDate, formatMoney, formatQty } from '@/ui'

type Row = Record<string, unknown>
const s = (v: unknown) => (v == null ? '' : String(v))
const n = (v: unknown) => (typeof v === 'number' ? v : Number(v))

function Shell({ title, testid, children }: { title: string; testid: string; children: React.ReactNode }) {
  return (
    <section data-testid={testid} className="rounded-xl border border-border bg-card p-3">
      <h2 className="px-1 pb-1 text-[13px] font-semibold text-muted">{title}</h2>
      {children}
    </section>
  )
}

function StockRows({ items }: { items: Row[] }) {
  if (!items.length) return <p className="px-1 text-base text-muted">Nothing found.</p>
  return (
    <ul className="max-lg:divide-y max-lg:divide-border lg:grid lg:grid-cols-2 lg:gap-x-10">
      {items.map((i) => {
        const low = n(i.current_stock) <= n(i.reorder_level)
        return (
          <li key={s(i.id)} className="lg:border-t lg:border-border flex min-h-12 items-center gap-3 py-2">
            <span className="min-w-0 flex-1 truncate text-base font-medium text-text">{s(i.name)}</span>
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-sm font-semibold ${i.out || n(i.current_stock) <= 0 ? 'bg-error-bg text-error' : low ? 'bg-warning-bg text-warning' : 'bg-surface2 text-text'}`}>
              {formatQty(i.current_stock as number)} {s(i.unit)}
            </span>
            <Link to={`/purchase/new?items=${s(i.id)}`} className="grid min-h-12 shrink-0 place-items-center px-1 text-sm font-semibold text-link">Reorder</Link>
          </li>
        )
      })}
    </ul>
  )
}

const FOLLOW_UPS: Record<string, string[]> = {
  low_stock: ['Show recent purchases', 'Which deliveries are pending?'],
  stock_of: ['What is low on stock?', 'Show recent purchases'],
  recent_purchases: ['Which deliveries are pending?', 'Total purchases this month'],
  purchase_summary: ['Show recent purchases', 'What is low on stock?'],
}

/** Fixed next questions under the latest answer. No extra AI call is made to show them. */
export function FollowUps({ tool, onAsk }: { tool: string; onAsk: (q: string) => void }) {
  const qs = FOLLOW_UPS[tool]
  if (!qs) return null
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Ask next" data-testid="follow-ups">
      {qs.map((q) => <Chip key={q} onClick={() => onAsk(q)}>{q}</Chip>)}
    </div>
  )
}

export function BusinessActionCard({ tool, data }: { tool: string; data: Row }) {
  if (tool === 'stock_of') return <Shell title="Stock" testid="data-card-stock"><StockRows items={(data.items as Row[]) ?? []} /></Shell>
  if (tool === 'low_stock') {
    const items = (data.items as Row[]) ?? []
    return (
      <Shell title={`Low on stock · ${s(data.count)} items${n(data.out_of_stock) ? `, ${s(data.out_of_stock)} out` : ''}`} testid="data-card-low-stock">
        <StockRows items={items} />
      </Shell>
    )
  }
  if (tool === 'recent_purchases') {
    const rows = (data.purchases as Row[]) ?? []
    return (
      <Shell title="Recent purchases" testid="data-card-purchases">
        {!rows.length ? <p className="px-1 text-base text-muted">No purchases yet.</p> : (
          <ul className="max-lg:divide-y max-lg:divide-border lg:grid lg:grid-cols-2 lg:gap-x-10">
            {rows.map((p) => (
              <li key={s(p.id)} className="lg:border-t lg:border-border">
                <Link to={`/purchase/detail/${s(p.id)}`} className="flex min-h-12 items-center gap-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-medium text-text">{s(p.supplier)}</span>
                    <span className="block truncate text-sm text-muted">{s(p.human_id)} · {formatDate(s(p.date))} · {s(p.delivery_status).replace(/_/g, ' ')}</span>
                  </span>
                  {p.total_amount != null && <span className="shrink-0 text-base font-semibold text-text">{formatMoney(p.total_amount as number)}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Shell>
    )
  }
  if (tool === 'purchase_summary') {
    return (
      <Shell title={`Purchases ${formatDate(s(data.date_from))}${data.date_from !== data.date_to ? ` – ${formatDate(s(data.date_to))}` : ''}`} testid="data-card-summary">
        <dl className="grid grid-cols-3 gap-2 divide-x divide-border text-center">
          <div className="py-1"><dt className="text-sm text-muted">Deals</dt><dd className="text-lg font-bold text-text">{s(data.deals)}</dd></div>
          <div className="py-1"><dt className="text-sm text-muted">Quantity</dt><dd className="text-lg font-bold text-text">{formatQty(data.total_qty as number)}</dd></div>
          <div className="py-1"><dt className="text-sm text-muted">Total</dt><dd className="text-lg font-bold text-text">{data.total_purchase != null ? formatMoney(data.total_purchase as number) : '—'}</dd></div>
        </dl>
      </Shell>
    )
  }
  return null
}
