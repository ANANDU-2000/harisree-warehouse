/** Port of notifications_page.dart (server notifications; client-derived warehouse/purchase alert cards not ported). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { Search } from '@/ui/icons'
import { api, bizPath } from '@/api/client'
import { useBusinessId, useIsStaff } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { BackBtn } from '@/features/contacts/BackBtn'
import { Button, Card, Chip, EmptyState, ErrorState, formatDateTime, PageHeader, SkeletonList, confirm, toast } from '@/ui'

type Obj = Record<string, unknown>
const s = (v: unknown) => (v == null ? '' : String(v))
export const NOTIF_FILTERS = [['all', 'All'], ['critical', 'Critical'], ['warehouse', 'Warehouse'], ['purchases', 'Purchases'], ['staff', 'Staff'], ['system', 'System']] as const
export function filterNotifications(rows: Obj[], filter: string, q: string): Obj[] {
  const t = q.trim().toLowerCase()
  return rows.filter((n) => {
    if (filter === 'critical' ? s(n.priority) !== 'critical' && s(n.priority) !== 'high' : filter !== 'all' && s(n.category) !== filter) return false
    return !t || s(n.title).toLowerCase().includes(t) || s(n.body).toLowerCase().includes(t)
  })
}
export function groupByDay(rows: Obj[], now = new Date()): [string, Obj[]][] {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const today = day(now), yest = today - 86_400_000
  const g: Record<string, Obj[]> = { Today: [], Yesterday: [], Earlier: [] }
  for (const n of rows) { const d = day(new Date(s(n.created_at))); (d === today ? g.Today! : d === yest ? g.Yesterday! : g.Earlier!).push(n) }
  return Object.entries(g).filter(([, v]) => v.length)
}

export default function NotificationsPage() {
  const bid = useBusinessId()
  const staff = useIsStaff()
  const qc = useQueryClient()
  const nav = useNavigate()
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const list = useQuery({ queryKey: ['notifications', bid], enabled: !!bid, queryFn: ({ signal }) => api<Obj[]>(bizPath(bid, '/notifications'), { signal, query: { per_page: 100 } }) })
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['notifications', bid] }); void qc.invalidateQueries({ queryKey: ['staff', bid, 'unread'] }) }
  const markAll = useMutation({ mutationFn: () => api(bizPath(bid, '/notifications/mark-all-read'), { method: 'POST' }), onSuccess: refresh, onError: (e) => toast.error(friendlyApiError(e)) })
  const clear = useMutation({ mutationFn: () => api(bizPath(bid, '/notifications/clear-all'), { method: 'DELETE' }), onSuccess: refresh, onError: (e) => toast.error(friendlyApiError(e)) })
  const rows = useMemo(() => filterNotifications(list.data ?? [], filter, q), [list.data, filter, q])
  const open = async (n: Obj) => {
    try { await api(bizPath(bid, `/notifications/${s(n.id)}`), { method: 'PATCH', body: { read: true } }); refresh() } catch { /* best effort like Dart */ }
    const r = s(n.action_route)
    if (r) nav(r)
  }
  return (
    <div data-testid="notifications-page" className="mx-auto max-w-3xl pb-24">
      <PageHeader title="Notifications" back={<BackBtn to={staff ? "/staff/home" : "/home"} />} actions={<>
        <Button small variant="ghost" loading={markAll.isPending} onClick={() => markAll.mutate()}>Mark all read</Button>
        <Button small variant="ghost" onClick={async () => { if (await confirm({ title: 'Clear notifications?', message: 'Stock alerts generated from live warehouse data will still appear until the stock issue is fixed.', confirmLabel: 'Clear', danger: true })) clear.mutate() }}>Clear</Button>
      </>} />
      <div className="mb-2 chip-row">{NOTIF_FILTERS.map(([k, l]) => <Chip key={k} selected={filter === k} onClick={() => setFilter(k)}>{l}</Chip>)}</div>
      <label className="mb-3 flex h-12 items-center gap-2 rounded-xl border-2 border-border bg-card px-3">
        <Search className="size-5 shrink-0 text-muted" />
        <input aria-label="Search notifications" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notifications" className="min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-muted outline-none" />
      </label>
      {list.isLoading ? <SkeletonList rows={6} /> : list.isError ? <ErrorState message="Could not refresh server notifications" onRetry={() => void list.refetch()} />
        : rows.length === 0 ? <EmptyState art="bell" title={q.trim() ? 'No matches' : filter === 'all' ? 'No alerts yet' : 'No alerts here'} message={q.trim() ? 'Try a different search or clear the search box.' : 'Stock, purchase, and system activity will appear here.'} action={<Button onClick={() => nav(staff ? '/staff/deliveries' : '/purchase/new')}>{staff ? 'Receive shipment' : 'New purchase'}</Button>} />
        : groupByDay(rows).map(([label, items]) => (
          <section key={label} className="mb-3"><h2 className="mb-1 text-sm font-bold text-muted uppercase">{label}</h2>
            <ul className="space-y-2">{items.map((n) => (
              <li key={s(n.id)}><button className="w-full text-left" data-testid="notification-row" onClick={() => void open(n)}>
                <Card className={`p-3 ${n.read_at ? '' : 'border-primary'}`}>
                  <span className="block font-extrabold">{s(n.title)}</span>
                  {s(n.body) && <span className="block text-body">{s(n.body)}</span>}
                  <span className="block text-sm text-muted">{formatDateTime(s(n.created_at))}{n.read_at ? '' : ' · Unread'}</span>
                </Card></button></li>))}</ul></section>))}
    </div>
  )
}
