/** Home: what is in the warehouse now and what the purchases say, in bags, boxes, tins and kg. */
import { useQuery } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { Link } from 'react-router'
import { api, bizPath } from '@/api/client'
import { Skeleton } from '@/ui'
import { Boxes, ClipboardList } from '@/ui/icons'

type Kind = 'physical' | 'system'
type Totals = Record<`${Kind}_${'bags' | 'boxes' | 'tins' | 'kg'}`, number> & { unchecked_items: number }
/** Each kind of pack keeps its own colour; the word always stands beside it. */
const UNITS = [['bags', 'text-unit-bag'], ['boxes', 'text-unit-box'], ['tins', 'text-unit-tin'], ['kg', 'text-unit-kg']] as const
const q = (v: number) => Math.round(v).toLocaleString('en-IN')

export function StockTotals({ bid, to }: { bid: string | null | undefined; to: string }) {
  const r = useQuery({ queryKey: ['stock', bid, 'totals'], queryFn: ({ signal }) => api<Totals>(bizPath(bid!, '/stock/inventory-summary'), { signal }), enabled: !!bid, refetchInterval: 60_000 })
  if (r.isLoading) return <Skeleton className="h-32 rounded-xl" />
  if (!r.data) return null
  const t = r.data
  const card = (label: string, Icon: typeof Boxes, kind: Kind, note: string) => (
    <Link to={to} data-testid={`home-${kind}`} className="min-w-0 rounded-xl border border-border bg-card px-3 py-2.5 hover:border-primary active:bg-surface2">
      <span className="flex items-center gap-1.5 text-[13px] font-semibold whitespace-nowrap text-body tablet:text-sm"><Icon className="size-4 shrink-0 text-primary" />{label}</span>
      <span className="mt-1.5 grid gap-0.5 tablet:flex tablet:justify-between tablet:gap-3 desktop:justify-start desktop:gap-10">
        {UNITS.map(([u, ink]) => (
          <span key={u} className="flex items-baseline gap-1.5 whitespace-nowrap"><span className="text-base leading-[22px] font-bold text-text">{q(t[`${kind}_${u}`])}</span>{' '}<span className={clsx('text-sm font-semibold', ink)}>{u}</span></span>
        ))}
      </span>
      <span className="mt-1.5 block text-xs leading-4 text-muted">{note}</span>
    </Link>
  )
  return (
    <section className="grid grid-cols-2 gap-2" aria-label="Stock now">
      {card('Warehouse stock', Boxes, 'physical', t.unchecked_items > 0 ? `${t.unchecked_items} not checked yet` : 'On the shelf now')}
      {card('System stock', ClipboardList, 'system', 'Goods received')}
    </section>
  )
}
