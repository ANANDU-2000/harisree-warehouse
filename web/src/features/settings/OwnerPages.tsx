/** Ports: owner_command_center_page.dart (/settings/owner-dashboard) and backup_page.dart (/settings/backup). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, apiBlob, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { downloadBlob } from '@/features/purchase/pdf/purchasePdf'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { ChevronRight, RefreshCw } from '@/ui/icons'
import { Button, ErrorState, formatDate, formatMoney, HeaderAction, ListCard, PageHeader, RowText, SectionTitle, SkeletonList, StatStrip, toast } from '@/ui'

type Obj = Record<string, unknown>
const o = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const s = (v: unknown) => (v == null ? '' : String(v))
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }

/** One quiet line instead of a full-page illustration when a section has nothing in it. */
const Quiet = ({ title, sub, link, onClick }: { title: string; sub?: string; link?: string; onClick?: () => void }) => (
  <div className="flex min-h-14 items-center gap-2 rounded-2xl border border-border bg-card py-2 pr-2 pl-4"><RowText wrap title={title} sub={sub} />{link && <Button small variant="ghost" className="shrink-0 px-3" onClick={onClick}>{link}<ChevronRight className="size-4" /></Button>}</div>
)

export function OwnerDashboardPage() {
  const bid = useBusinessId(); const nav = useNavigate(); const qc = useQueryClient()
  const dash = useQuery({ queryKey: ['ops', bid, 'owner-dashboard'], enabled: !!bid, queryFn: () => api<Obj>(bizPath(bid, '/owner/dashboard')) })
  const wa = useQuery({ queryKey: ['ops', bid, 'owner-wa'], enabled: !!bid, queryFn: () => api<Obj>(bizPath(bid, '/owner/whatsapp-deliveries')) })
  const resend = useMutation({ mutationFn: (po: string) => api(bizPath(bid, `/owner/whatsapp-deliveries/${po}/resend`), { method: 'POST' }), onSuccess: () => { toast.success('Resend queued'); void qc.invalidateQueries({ queryKey: ['ops', bid, 'owner-wa'] }) }, onError: (e) => toast.error(friendlyApiError(e)) })
  const d = dash.data ?? {}
  const exceptions = (d.exceptions as Obj[]) ?? []; const staff = Object.entries(o(d.staff_performance)).length ? Object.entries(o(d.staff_performance)) : ((d.staff_performance as Obj[]) ?? []).map((x) => [s(x.staff_id), x] as [string, Obj])
  const stock = o(d.stock); const backup = o(d.backup)
  const deliveries = ((wa.data?.items ?? wa.data?.deliveries ?? []) as Obj[])
  return (
    <div data-testid="owner-dashboard-page" className="mx-auto max-w-5xl">
      <PageHeader title="Owner command center" actions={<HeaderAction variant="ghost" label="Refresh" icon={<RefreshCw className="size-5" />} onClick={() => { void dash.refetch(); void wa.refetch() }} />} />
      {dash.isLoading ? <SkeletonList rows={5} /> : dash.isError ? <ErrorState message={friendlyApiError(dash.error)} onRetry={() => void dash.refetch()} /> : (
        <div>
          <StatStrip data-testid="owner-summary" items={[
            { label: 'Low stock', value: num(stock.low_count), tone: num(stock.low_count) ? 'text-warning' : undefined },
            { label: 'Out of stock', value: num(stock.out_count), tone: num(stock.out_count) ? 'text-error' : undefined },
            { label: 'Spend (7d)', value: formatMoney(num(o(d.comparison).spend_last_7_days)) },
            { label: 'Damage pending', value: num(o(d.damage).pending_count) },
            { label: 'WhatsApp queue', value: num(o(d.whatsapp).needs_attention) },
            { label: 'AI requests today', value: num(o(d.ai_usage).requests_today) },
            { label: 'Last backup', value: backup.last_at ? formatDate(s(backup.last_at)) : 'None' },
            { label: 'Backup status', value: s(backup.last_status) || 'None' },
          ]} />
          <div className="grid gap-x-4 desktop:grid-cols-2">
            <section className="min-w-0">
              <SectionTitle>Needs attention</SectionTitle>
              {exceptions.length === 0 ? <Quiet title="No exceptions right now" sub="Low stock and delivery issues will show here." link="Stock" onClick={() => nav('/stock')} />
                : <ul className="space-y-2">{exceptions.map((e, i) => <li key={i} className="rounded-xl border border-border-strong bg-white text-text px-4 py-3 text-sm font-semibold">{s(e.message) || '—'}</li>)}</ul>}
            </section>
            <section className="min-w-0">
              <SectionTitle>Staff tasks</SectionTitle>
              {staff.length === 0 ? <Quiet title="No staff tasks yet" sub="Assigned warehouse tasks will show here." link="Tasks" onClick={() => nav('/staff/tasks-board')} />
                : <ListCard>{staff.map(([id, v]) => <li key={id} className="flex min-h-14 items-center px-4 py-2"><RowText title={`Staff ${id}`} sub={`done ${num(o(v).completed)} · pending ${num(o(v).pending)} · rejected ${num(o(v).rejected)}`} /></li>)}</ListCard>}
            </section>
          </div>
          <SectionTitle>WhatsApp PO deliveries</SectionTitle>
          {deliveries.length === 0 ? <Quiet title="No delivery attempts yet" /> : <ListCard>{deliveries.map((w) => (
            <li key={s(w.po_id)} className="flex min-h-14 items-center gap-2 py-2 pr-2 pl-4"><RowText wrap title={`${s(w.status)} · PO ${s(w.po_id)}`} sub={s(w.error_message)} />
              {(w.status === 'failed' || w.status === 'pending_manual') && <Button small className="px-3.5" onClick={() => resend.mutate(s(w.po_id))}>Resend</Button>}</li>))}</ListCard>}
        </div>)}
    </div>
  )
}

export function BackupPage() {
  const bid = useBusinessId(); const [busy, setBusy] = useState('')
  const today = new Date().toISOString().slice(0, 10)
  const run = async (key: string, path: string, name: string, query?: Record<string, string>, post?: unknown) => {
    setBusy(key)
    try { downloadBlob(await apiBlob(bizPath(bid, path), query, false, post), name); toast.success('Download ready') } catch (e) { toast.error(friendlyApiError(e)) } finally { setBusy('') }
  }
  const month = today.slice(0, 7)
  const row = (key: string, title: string, sub: string, label: string, go: () => void) => (
    <li key={key} className="flex min-h-18 items-center gap-3 py-3 pr-3 pl-4"><RowText wrap title={title} sub={sub} /><Button small variant="secondary" className="shrink-0 px-4" aria-label={label} loading={busy === key} onClick={go}>{busy === key ? label : 'Download'}</Button></li>
  )
  return (
    <div data-testid="backup-page" className="mx-auto max-w-3xl">
      <PageHeader title="Backup & export" />
      <ListCard>
        {row('stock', 'Stock inventory', 'Excel file with every item and its current quantity', 'Download stock Excel', () => void run('stock', '/exports/stock-inventory.xlsx', `stock_inventory_${today}.xlsx`))}
        {row('pdf', 'Purchases this month', 'PDF report', 'Download purchases PDF', () => void run('pdf', '/exports/purchases-month.pdf', `purchases_${month}.pdf`))}
        {row('zip', 'Full backup', 'ZIP file for this month', 'Download full backup', () => void run('zip', '/exports/backup', `backup_${today}.zip`, undefined, { range_preset: 'month' }))}
        {row('json', 'Data export', 'JSON file for other systems', 'Download JSON', () => void run('json', '/exports/backup/export', `backup_${today}.json`))}
      </ListCard>
    </div>
  )
}
