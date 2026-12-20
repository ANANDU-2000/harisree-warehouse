/** Ports: owner_command_center_page.dart (/settings/owner-dashboard) and backup_page.dart (/settings/backup). */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, apiBlob, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { downloadBlob } from '@/features/purchase/pdf/purchasePdf'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, EmptyState, ErrorState, formatMoney, PageHeader, SkeletonList, toast } from '@/ui'

type Obj = Record<string, unknown>
const o = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const s = (v: unknown) => (v == null ? '' : String(v))
const num = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }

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
    <div data-testid="owner-dashboard-page">
      <PageHeader title="Owner command center" actions={<Button small variant="secondary" onClick={() => { void dash.refetch(); void wa.refetch() }}>Refresh</Button>} />
      {dash.isLoading ? <SkeletonList rows={5} /> : dash.isError ? <ErrorState message={friendlyApiError(dash.error)} onRetry={() => void dash.refetch()} /> : (
        <div className="space-y-3">
          <h2 className="text-xl font-extrabold">Needs attention</h2>
          {exceptions.length === 0 ? <EmptyState title="No exceptions right now" message="Low stock and delivery issues will show here." action={<Button onClick={() => nav('/stock')}>Open stock</Button>} />
            : exceptions.map((e, i) => <p key={i} className="rounded-lg bg-warning-bg p-3 font-semibold">{s(e.message) || '—'}</p>)}
          <Card className="space-y-1 p-3.5" data-testid="owner-summary">
            <p>Stock · low {num(stock.low_count)} · out {num(stock.out_count)}</p>
            <p>Spend (7d): {formatMoney(num(o(d.comparison).spend_last_7_days))}</p>
            <p>Backup: {s(backup.last_status) || 'none'}{backup.last_at ? ` · ${s(backup.last_at)}` : ''}</p>
            <p>Damage pending: {num(o(d.damage).pending_count)} · AI today: {num(o(d.ai_usage).requests_today)} · WhatsApp queue: {num(o(d.whatsapp).needs_attention)}</p>
          </Card>
          <h2 className="text-lg font-extrabold">WhatsApp PO deliveries</h2>
          <Button small variant="secondary" onClick={() => void wa.refetch()}>Refresh delivery log</Button>
          {deliveries.length === 0 ? <EmptyState title="No delivery attempts yet" message="" /> : deliveries.map((w) => (
            <Card key={s(w.po_id)} className="flex items-center gap-2 p-3"><span className="flex-1"><b>{s(w.status)} · PO {s(w.po_id)}</b><span className="block text-body">{s(w.error_message)}</span></span>
              {(w.status === 'failed' || w.status === 'pending_manual') && <Button small onClick={() => resend.mutate(s(w.po_id))}>Resend</Button>}</Card>))}
          <h2 className="text-lg font-extrabold">Staff tasks</h2>
          {staff.length === 0 ? <EmptyState title="No staff tasks yet" message="Assigned warehouse tasks will summarize here." action={<Button onClick={() => nav('/staff/tasks-board')}>Open tasks board</Button>} />
            : staff.map(([id, v]) => <Card key={id} className="p-3"><b>Staff {id}</b><span className="block text-body">done {num(o(v).completed)} · pending {num(o(v).pending)} · rejected {num(o(v).rejected)}</span></Card>)}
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
  return (
    <div data-testid="backup-page">
      <PageHeader title="Backup & export" />
      <div className="max-w-xl space-y-3">
        <Card className="space-y-2 p-4"><p className="font-extrabold">Stock inventory (Excel)</p><Button variant="secondary" block loading={busy === 'stock'} onClick={() => void run('stock', '/exports/stock-inventory.xlsx', `stock_inventory_${today}.xlsx`)}>Download stock Excel</Button></Card>
        <Card className="space-y-2 p-4"><p className="font-extrabold">Purchases this month (PDF)</p><Button variant="secondary" block loading={busy === 'pdf'} onClick={() => void run('pdf', '/exports/purchases-month.pdf', `purchases_${month}.pdf`)}>Download purchases PDF</Button></Card>
        <Card className="space-y-2 p-4"><p className="font-extrabold">Full backup (ZIP)</p><Button variant="secondary" block loading={busy === 'zip'} onClick={() => void run('zip', '/exports/backup', `backup_${today}.zip`, undefined, { range_preset: 'month' })}>Download full backup</Button></Card>
        <Card className="space-y-2 p-4"><p className="font-extrabold">Data export (JSON)</p><Button variant="secondary" block loading={busy === 'json'} onClick={() => void run('json', '/exports/backup/export', `backup_${today}.json`)}>Download JSON</Button></Card>
      </div>
    </div>
  )
}
