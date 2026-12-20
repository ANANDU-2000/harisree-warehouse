/** Port of staff_home_page.dart + staff_home_dashboard_widgets.dart (/staff/home). */
import { useAlertSound } from '@/lib/useAlertSound'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Boxes, ClipboardList, History, LayoutGrid, Layers, LogOut, PackageOpen, QrCode, Receipt, Search, Settings, Tag, Truck, TriangleAlert, Scale, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId, useSession } from '@/auth/session'
import { statusCountsFromSummary } from '@/features/stock/stockList'
import { openingStockMissing } from '@/features/home/homeData'
import { Button, Card, confirm, EmptyState, ErrorState, Sheet, Skeleton } from '@/ui'
import { StaffDeliveryTile } from './StaffDeliveriesPage'
import { staffSectionsTotal, useStaffDeliveries } from './staffDeliveries'

type Obj = Record<string, unknown>
type Focus = 'all' | 'barcode' | 'stock' | 'purchase'
const FOCUS_LABEL: Record<Focus, string> = { all: 'All tasks', barcode: 'Barcode & labels', stock: 'Stock & warehouse', purchase: 'Purchases & delivery' }
const FOCUS_KEY = 'hx.staffHomeFocus'
export const showsBarcodeTools = (f: Focus) => f === 'all' || f === 'barcode'
export const showsPurchaseTools = (f: Focus) => f === 'all' || f === 'purchase'
const loadFocus = (): Focus => { const r = typeof localStorage !== 'undefined' ? localStorage.getItem(FOCUS_KEY) : null; return (['all', 'barcode', 'stock', 'purchase'] as const).find((f) => f === r) ?? 'all' }

const todayApi = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}` }
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
const initials = (name: string) => { const p = name.trim().split(/\s+/).filter(Boolean).slice(0, 2); return p.length ? p.map((w) => w[0]!.toUpperCase()).join('') : 'S' }
const dEEE = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

export function staffActivityLabel(a: string): string {
  switch (a.toUpperCase()) {
    case 'STAFF_LOGIN': return 'Signed in'
    case 'STAFF_LOGOUT': return 'Signed out'
    case 'PURCHASE_CREATE': return 'Purchase saved'
    case 'SCAN': case 'BARCODE_SCAN': return 'Barcode scan'
    default: return a.replace(/_/g, ' ')
  }
}
export function summarizeStaffToday(activity: Obj[], audits: Obj[]) {
  let scanned = 0, created = 0, verifications = 0, purchases = 0
  for (const r of activity) {
    const a = String(r.action_type ?? r.action ?? '').toUpperCase()
    if (a.includes('SCAN')) scanned++
    else if (a.includes('ITEM') && a.includes('CREATE')) created++
    else if (a.includes('VERIF')) verifications++
    else if (a.includes('PURCHASE')) purchases++
  }
  return { scanned, stockUpdates: audits.length, itemsCreated: created, verifications, purchases, total: scanned + audits.length + created + verifications + purchases }
}
const timeAgo = (at: Date) => {
  const s = (Date.now() - at.getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return at.toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })
}

function Header({ title, subtitle }: { title: string; subtitle: string }) {
  return <div className="mt-4 mb-2"><h2 className="text-lg font-extrabold">{title}</h2><p className="text-muted">{subtitle}</p></div>
}
function Kpi({ label, value, icon: Icon, tone, to }: { label: string; value: number | string; icon: LucideIcon; tone: string; to: string }) {
  return (
    <Link to={to} className="flex-1" data-testid={`staff-kpi-${label.toLowerCase().replace(' ', '-')}`}>
      <Card className="flex flex-col items-start gap-1 p-3"><Icon className={`size-5 ${tone}`} /><span className="text-2xl font-black">{value}</span><span className="text-body">{label}</span></Card>
    </Link>
  )
}
function Attention({ icon: Icon, title, subtitle, count, tone, to }: { icon: LucideIcon; title: string; subtitle: string; count: number; tone: string; to: string }) {
  return (
    <Link to={to} data-testid="staff-attention" className="mb-2 block">
      <Card className="flex items-center gap-3 p-3"><Icon className={`size-6 ${tone}`} /><span className="min-w-0 flex-1"><span className="block font-extrabold">{title}</span><span className="block text-body">{subtitle}</span></span><span className={`text-xl font-black ${tone}`}>{count}</span></Card>
    </Link>
  )
}

export default function StaffHomePage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { profile, business, signOut } = useSession()
  const [focus, setFocusState] = useState<Focus>(loadFocus)
  const [profileOpen, setProfileOpen] = useState(false)
  const setFocus = (f: Focus) => { localStorage.setItem(FOCUS_KEY, f); setFocusState(f) }
  const name = String((profile as unknown as Obj | null)?.name ?? (profile as unknown as Obj | null)?.full_name ?? '').trim() || 'Staff'
  const on = { enabled: !!bid, staleTime: 30_000 }

  const pipeline = useQuery({ ...on, queryKey: ['staff', bid, 'pipeline'], queryFn: ({ signal }) => api<Obj>(bizPath(bid, '/trade-purchases/delivery-pipeline'), { signal }) })
  const summary = useQuery({ ...on, queryKey: ['staff', bid, 'alerts-summary'], queryFn: ({ signal }) => api<Obj>(bizPath(bid, '/stock/alerts/summary'), { signal }) })
  const opening = useQuery({ ...on, queryKey: ['staff', bid, 'opening-missing'], queryFn: () => openingStockMissing(bid) })
  const mismatch = useQuery({ ...on, queryKey: ['staff', bid, 'variances-today'], queryFn: async ({ signal }) => (await api<unknown[]>(bizPath(bid, '/stock/variances/today'), { signal })).length })
  const activity = useQuery({ ...on, queryKey: ['staff', bid, 'activity-today'], queryFn: ({ signal }) => api<Obj[]>(bizPath(bid, '/activity-log'), { signal, query: { period: 'today', page: 1, per_page: 80 } }) })
  const audits = useQuery({ ...on, queryKey: ['staff', bid, 'audit-today'], queryFn: ({ signal }) => api<Obj[]>(bizPath(bid, '/stock/audit/feed'), { signal, query: { limit: 200, on: todayApi() } }) })
  const unread = useQuery({ ...on, queryKey: ['staff', bid, 'unread'], queryFn: async ({ signal }) => n((await api<Obj>(bizPath(bid, '/notifications/unread-count'), { signal })).unread) })
  useAlertSound(unread.data)
  const deliveries = useStaffDeliveries()

  const pendingP = pipeline.data
    ? ['pending', 'dispatched', 'in_transit', 'arrived', 'staff_verifying', 'staff_verified', 'partial'].reduce((s, k) => s + n(pipeline.data![k]), 0)
    : deliveries.data ? staffSectionsTotal(deliveries.data) : 0
  const counts = summary.data ? statusCountsFromSummary(summary.data) : null
  const lowCount = counts ? counts.low + counts.critical + counts.out : 0
  const missingCount = counts?.missing_code ?? 0
  const openingCount = n(opening.data?.missing_count)
  const mismatchCount = mismatch.data ?? 0
  const sum = summarizeStaffToday(activity.data ?? [], audits.data ?? [])
  const pendingList = deliveries.data ? [...deliveries.data.dispatched, ...deliveries.data.arrived, ...deliveries.data.pendingVerification].sort((a, b) => a.purchaseDate.getTime() - b.purchaseDate.getTime()) : []
  const showAttention = openingCount > 0 || (showsBarcodeTools(focus) && missingCount > 0) || mismatchCount > 0
  const refresh = () => void qc.invalidateQueries()

  const tools: { label: string; icon: LucideIcon; to: string; badge?: number; hide?: boolean }[] = [
    { label: 'Search', icon: Search, to: '/staff/search' },
    { label: 'Gallery', icon: LayoutGrid, to: '/staff/items' },
    { label: 'Categories', icon: Layers, to: '/catalog/taxonomy' },
    { label: 'Stock', icon: Boxes, to: '/staff/stock' },
    { label: 'Labels', icon: Tag, to: '/barcode/bulk-print', hide: !showsBarcodeTools(focus) },
    { label: 'Purchases', icon: Receipt, to: '/staff/purchase-history' },
    { label: 'Low stock', icon: TriangleAlert, to: '/staff/low-stock', badge: lowCount },
    { label: 'Daily log', icon: History, to: '/staff/activity' },
  ]

  const recent = [
    ...(activity.data ?? []).map((r) => ({ label: staffActivityLabel(String(r.action_type ?? r.action ?? '')), sub: r.item_name ? String(r.item_name) : null, when: new Date(String(r.created_at ?? '')), itemId: r.item_id ? String(r.item_id) : null })),
  ].map((x) => ({ ...x, when: Number.isNaN(x.when.getTime()) ? new Date() : x.when })).sort((a, b) => b.when.getTime() - a.when.getTime()).slice(0, 8)

  const logout = async () => {
    setProfileOpen(false)
    if (await confirm({ title: 'Log out of Harisree Warehouse?', message: 'You will need to sign in again to continue.', confirmLabel: 'Logout' })) { signOut(); nav('/login', { replace: true }) }
  }

  return (
    <div className="mx-auto max-w-[560px]" data-testid="staff-home-page">
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Profile" onClick={() => setProfileOpen(true)} className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft font-black text-primary">{initials(name)}</button>
        <p className="min-w-0 flex-1 text-body"><b className="text-text" data-testid="staff-name">{name}</b> · STAFF · {dEEE.format(new Date())}</p>
        <Link to="/notifications" aria-label="Notifications" className="relative hidden size-11 place-items-center tablet:grid">
          <Bell className="size-6" />
          {(unread.data ?? 0) > 0 && <span className="absolute top-1 right-1 rounded-full bg-error px-1.5 text-xs font-extrabold text-white" data-testid="staff-bell-count">{(unread.data ?? 0) > 99 ? '99+' : unread.data}</span>}
        </Link>
      </div>

      <div className="mt-3 flex gap-2">
        {pipeline.isLoading ? <Skeleton className="h-20 w-full" /> : pipeline.isError && !pipeline.data ? <div className="w-full"><ErrorState message="Could not load delivery counts" onRetry={refresh} /></div> : (
          <>
            <Kpi label="Pending" value={pendingP} icon={Truck} tone="text-warning" to="/staff/deliveries" />
            <Kpi label="Delivered" value={n(pipeline.data?.stock_committed)} icon={PackageOpen} tone="text-success" to="/staff/deliveries" />
            <Kpi label="Low stock" value={lowCount} icon={TriangleAlert} tone="text-error" to="/staff/low-stock" />
          </>
        )}
      </div>

      {pendingP > 0 && (
        <>
          <Header title="Pending deliveries" subtitle="Verify arrivals on the floor" />
          <div className="flex flex-col gap-2" data-testid="staff-home-deliveries">
            {pendingList.slice(0, 3).map((p, i) => <StaffDeliveryTile key={p.id} index={i + 1} p={p} />)}
            {pendingList.length > 3 && <Button variant="ghost" onClick={() => nav('/staff/deliveries')}>View all {pendingList.length} deliveries</Button>}
          </div>
        </>
      )}

      <Header title="Your shift today" subtitle="Scans, stock updates, purchases" />
      {activity.isLoading || audits.isLoading ? <Skeleton className="h-16 w-full" />
        : sum.total === 0 && pendingP === 0 ? <EmptyState title="No activity today" message="Scan a barcode or update stock to log your shift work." action={<Button onClick={() => nav('/barcode/scan')}>Scan barcode</Button>} />
        : (
          <div className="grid grid-cols-4 gap-2" data-testid="staff-shift">
            {([['Scans', sum.scanned], ['Stock', sum.stockUpdates], ['Purchases', sum.purchases], ['Deliveries', pendingP]] as const).map(([l, v]) => (
              <Card key={l} className="flex flex-col items-center !p-1.5"><span className="text-lg font-black">{activity.isError || audits.isError ? "–" : v}</span><span className="text-xs text-body">{l}</span></Card>
            ))}
          </div>
        )}

      <Header title="Tools" subtitle="Search, stock, labels, and low stock" />
      <div className="grid grid-cols-3 gap-2 min-[900px]:grid-cols-4">
        {tools.filter((t) => !t.hide).map((t) => (
          <Link key={t.label} to={t.to} className="relative flex min-h-22 flex-col items-center justify-center gap-1 rounded-xl bg-primary-soft font-bold text-primary" data-testid={`staff-tool-${t.label.toLowerCase().replace(' ', '-')}`}>
            <t.icon className="size-6" />{t.label}
            {(t.badge ?? 0) > 0 && <span className="absolute top-1 right-2 rounded-full bg-warning px-1.5 text-xs font-extrabold text-white">{t.badge}</span>}
          </Link>
        ))}
      </div>

      <Header title="Quick actions" subtitle="Fast jump for floor work" />
      <div className="flex gap-2.5">
        <Kpi label="Deliveries" value={pendingP} icon={Truck} tone="text-primary" to="/staff/deliveries" />
        <Kpi label="Low stock" value={lowCount} icon={TriangleAlert} tone="text-warning" to="/stock" />
        <Kpi label="Scan" value="" icon={QrCode} tone="text-primary" to="/staff/scan" />
      </div>

      <Header title="Start here" subtitle="Scan and quick actions" />
      <Link to="/staff/scan" className="flex h-13 items-center justify-center gap-2.5 rounded-2xl bg-primary font-black text-white shadow-md" data-testid="staff-scan-cta"><QrCode className="size-6" />Scan barcode</Link>

      {showAttention && (
        <>
          <Header title="Needs attention" subtitle="Other warehouse items" />
          {openingCount > 0 && <Attention icon={PackageOpen} title="Opening stock" subtitle="Items need initial stock setup" count={openingCount} tone="text-warning" to="/stock/opening-setup" />}
          {showsBarcodeTools(focus) && missingCount > 0 && <Attention icon={Tag} title="Missing barcodes" subtitle="Items need labels before bulk print" count={missingCount} tone="text-error" to="/stock/missing-barcodes" />}
          {mismatchCount > 0 && <Attention icon={Scale} title="Stock mismatch" subtitle="Physical count differs from system" count={mismatchCount} tone="text-error" to="/staff/stock" />}
        </>
      )}

      <Header title="Recent activity" subtitle="Latest stock and warehouse updates" />
      {activity.isLoading ? <Skeleton className="h-24 w-full" />
        : activity.isError ? <ErrorState message="Could not load recent activity" onRetry={() => void activity.refetch()} />
        : recent.length === 0 ? <EmptyState title="No activity yet today" message="Scans, stock updates, and purchases will show here." action={<Button onClick={() => nav('/barcode/scan')}>Scan barcode</Button>} />
        : (
          <ul data-testid="staff-recent">
            {recent.map((r, i) => (
              <li key={i}>
                <button type="button" disabled={!r.itemId} onClick={() => r.itemId && nav(`/catalog/item/${r.itemId}?source=scan`)} className="flex w-full items-center gap-3 py-2 text-left">
                  <span className="grid size-8 place-items-center rounded-full bg-primary-soft text-primary"><ClipboardList className="size-4" /></span>
                  <span className="min-w-0 flex-1"><span className="block font-extrabold">{r.label}</span>{r.sub && <span className="block truncate text-body">{r.sub}</span>}</span>
                  <span className="text-body">{timeAgo(r.when)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      <div className="text-right"><Button variant="ghost" onClick={() => nav('/staff/activity')}>Full activity log</Button></div>

      <Sheet open={profileOpen} onClose={() => setProfileOpen(false)} title={name}>
        <div className="flex flex-col gap-2">
          <p className="text-body">Role: Staff · {business?.branding_title || business?.name || 'Workspace'}</p>
          <Button variant="secondary" icon={<Settings className="size-4" />} onClick={() => { setProfileOpen(false); nav('/staff/settings') }}>Settings</Button>
          <h3 className="mt-2 font-extrabold">Home focus</h3>
          {(Object.keys(FOCUS_LABEL) as Focus[]).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={focus === f} onClick={() => setFocus(f)} className={`min-h-12 rounded-md px-3 text-left font-semibold ${focus === f ? 'bg-primary-soft text-primary' : ''}`}>{focus === f ? '◉' : '○'} {FOCUS_LABEL[f]}</button>
          ))}
          <Button variant="danger" icon={<LogOut className="size-4" />} onClick={() => void logout()}>Logout</Button>
        </div>
      </Sheet>
    </div>
  )
}
