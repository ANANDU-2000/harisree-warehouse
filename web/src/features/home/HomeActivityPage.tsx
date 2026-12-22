/** Port of home/presentation/home_warehouse_activity_page.dart (/home/activity). Shares the home period. */
import { ArrowLeft, History, RefreshCw } from '@/ui/icons'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useBusinessId } from '@/auth/session'
import { Button, Skeleton } from '@/ui'
import type { HomeActivityItem } from './activityFeed'
import { ActivityDetailRow, ActivityDetailSheet, ActivityTableHeader, PeriodFilterRow, activityTitle, useWarehouseActivity } from './activityUi'
import { isPurchaseDelivery } from './activityFeed'
import { useHomePeriod } from './homeData'

export default function HomeActivityPage() {
  const bid = useBusinessId()
  const navigate = useNavigate()
  const period = useHomePeriod((s) => s.period)
  const q = useWarehouseActivity(bid, { full: true })
  const [sheet, setSheet] = useState<HomeActivityItem | null>(null)
  const items = q.data
  const back = () => (window.history.length > 1 ? void navigate(-1) : void navigate('/home'))

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-2" data-testid="home-activity-page">
      <header className="flex items-center gap-2 tablet:!hidden">
        <button type="button" aria-label="Back" onClick={back} className="grid size-11 place-items-center rounded-full hover:bg-surface2"><ArrowLeft className="size-6" /></button>
        <h1 className="flex-1 text-xl font-extrabold text-text">Warehouse activity</h1>
        <button type="button" aria-label="Refresh" onClick={() => void q.refetch()} className="grid size-11 place-items-center rounded-full hover:bg-surface2"><RefreshCw className="size-5" /></button>
      </header>
      <h1 className="sr-only max-tablet:hidden">Warehouse activity</h1>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1"><PeriodFilterRow sticky={false} /></div>
        <button type="button" aria-label="Refresh" onClick={() => void q.refetch()} className="hidden size-11 place-items-center rounded-full hover:bg-surface2 tablet:grid"><RefreshCw className="size-5" /></button>
      </div>
      <p className="text-sm text-muted">Applies to purchase center and warehouse activity</p>
      {q.isFetching && !!items?.length && <div className="h-0.5 w-full animate-pulse bg-primary" role="progressbar" aria-label="Refreshing" />}

      {!items && q.isPending ? (
        <div className="flex flex-col gap-2 rounded-xl border-2 border-border bg-card p-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-6" />)}</div>
      ) : !items && q.isError ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-border bg-card p-8 text-center" data-testid="activity-error">
          <p className="font-bold text-text">Could not load activity</p>
          <p className="text-sm text-muted">Check your connection, then retry.</p>
          <Button onClick={() => void q.refetch()}>Retry</Button>
        </div>
      ) : !items?.length ? (
        <div className="flex flex-col items-center gap-2 p-10 text-center" data-testid="activity-empty">
          <History className="size-10 text-muted" />
          <p className="font-bold text-text">No activity in this period</p>
          <p className="text-sm text-muted">Deliveries, purchases, and stock updates appear here.</p>
        </div>
      ) : (
        <>
          <div>
            <p className="text-lg font-extrabold text-text">{activityTitle(period)}</p>
            <p className="text-base text-muted" data-testid="activity-count">{`${items.length} events in period`}</p>
          </div>
          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            {items.some(isPurchaseDelivery) && <ActivityTableHeader />}
            <div className="divide-y divide-border">
              {items.map((it, i) => <ActivityDetailRow key={`${it.routeId ?? ''}-${it.at.getTime()}-${i}`} item={it} onTap={() => setSheet(it)} />)}
            </div>
          </div>
        </>
      )}
      <ActivityDetailSheet item={sheet} onClose={() => setSheet(null)} />
    </div>
  )
}
