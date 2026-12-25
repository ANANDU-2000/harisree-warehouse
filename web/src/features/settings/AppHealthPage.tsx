/** /settings/app-health: faults of the app, the last backup and the last update. Only the owner. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, bizPath } from '@/api/client'
import { useSession } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { APP_VERSION } from '@/lib/faults'
import { CheckCircle2, CircleAlert } from '@/ui/icons'
import { Button, Card, ErrorState, PageHeader, SkeletonList, toast } from '@/ui'

interface Fault { id: string; kind: 'app' | 'server'; message: string; page: string | null; detail: string | null; version: string | null; role: string | null; times: number; first_at: string; last_at: string; fixed: boolean }
interface Health { errors: Fault[]; backup: { ok: boolean; at: string } | null; update: { ok: boolean; version: string | null; at: string | null; step: string | null } | null; parts: { name: string; ok: boolean | null; say: string }[] }
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '')

export default function AppHealthPage() {
  const bid = useSession((s) => s.business?.id ?? '')
  const owner = useSession((s) => s.business?.role?.toLowerCase() === 'owner')
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['app-health', bid], enabled: !!bid && owner, refetchInterval: 60_000, queryFn: ({ signal }) => api<Health>(bizPath(bid, '/app-health'), { signal }) })
  const fix = useMutation({
    mutationFn: (id: string) => api(bizPath(bid, `/app-health/${id}/fixed`), { method: 'POST' }),
    onSuccess: () => { toast.success('Marked as fixed'); void qc.invalidateQueries({ queryKey: ['app-health', bid] }) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const d = q.data
  const open = d?.errors.filter((e) => !e.fixed) ?? [], fixed = d?.errors.filter((e) => e.fixed) ?? []
  const copy = async () => {
    const text = [`Harisree ${APP_VERSION}`, ...open.map((e) => [`${e.times}x ${e.message}`, `page ${e.page ?? '-'}, ${e.role ?? 'server'}, version ${e.version ?? '-'}, last ${e.last_at}`, e.detail].filter(Boolean).join('\n'))].join('\n\n')
    try { await navigator.clipboard.writeText(text); toast.success('Copied') } catch { toast.error('Could not copy') }
  }
  return (
    <div data-testid="app-health-page" className="mx-auto grid max-w-3xl gap-4 pb-10">
      <PageHeader title="App health" back={<BackBtn to="/settings" />} />
      {!owner ? <Card className="p-4 text-body">Only the owner can see this page.</Card>
        : q.isError ? <ErrorState message={friendlyApiError(q.error)} onRetry={() => void q.refetch()} /> : !d ? <SkeletonList rows={5} /> : (
        <>
          <Card className="divide-y divide-border px-4" data-testid="health-parts">
            <Line ok={open.length === 0} title={open.length ? `${open.length} ${open.length === 1 ? 'problem' : 'problems'} to look at` : 'No open problems'} />
            <Line ok={d.backup ? d.backup.ok : null} title="Backup" sub={d.backup ? `${d.backup.ok ? 'Made' : 'Did not work'}, ${when(d.backup.at)}` : 'None yet. It is made every night at 2.'} />
            <Line ok={d.update ? d.update.ok : null} title="Last update" sub={d.update ? (d.update.ok ? `Done, ${when(d.update.at)}` : `Did not go through, ${when(d.update.at)}. The old version keeps running.`) : 'Not known on this server yet'} />
            {d.parts.map((p) => <Line key={p.name} ok={p.ok} title={p.name} sub={p.say} />)}
            <p className="py-3 text-[15px] text-muted">Version of this app: {APP_VERSION}</p>
          </Card>
          {open.length > 0 && (
            <Card className="grid gap-2 p-4" data-testid="health-open">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2"><h2 className="min-w-0 flex-1 text-[17px] font-bold">Problems</h2><Button variant="secondary" onClick={() => void copy()}>Copy for the developer</Button></div>
              <ul className="divide-y divide-border">{open.map((e) => <Row key={e.id} e={e}><button type="button" disabled={fix.isPending} onClick={() => fix.mutate(e.id)} className="min-h-11 shrink-0 px-2 font-semibold whitespace-nowrap text-link">Mark fixed</button></Row>)}</ul>
            </Card>
          )}
          {fixed.length > 0 && (
            <details className="rounded-2xl border border-border bg-card px-4" data-testid="health-fixed">
              <summary className="flex min-h-14 cursor-pointer items-center font-semibold">Fixed ({fixed.length})</summary>
              <ul className="divide-y divide-border pb-2">{fixed.map((e) => <Row key={e.id} e={e} />)}</ul>
            </details>
          )}
          <p className="px-1 text-[15px] leading-6 text-muted">Names, amounts, phone numbers and what people typed are never kept here. A problem leaves the list after 30 days. If a fixed one happens again, it comes back.</p>
        </>
      )}
    </div>
  )
}
const Line = ({ ok, title, sub }: { ok: boolean | null; title: string; sub?: string }) => (
  <div className="flex min-h-14 items-center gap-3 py-2.5">
    {ok ? <CheckCircle2 className="size-6 shrink-0 text-success" aria-label="Good" /> : <CircleAlert className={`size-6 shrink-0 ${ok === null ? 'text-muted' : 'text-error'}`} aria-label={ok === null ? 'Not known' : 'Problem'} />}
    <span className="min-w-0 flex-1"><b className="block font-semibold">{title}</b>{sub && <span className="block text-[15px] leading-5 text-body">{sub}</span>}</span>
  </div>
)
const Row = ({ e, children }: { e: Fault; children?: React.ReactNode }) => (
  <li className="flex items-start gap-2 py-2.5" data-testid="health-fault">
    <span className="min-w-0 flex-1">
      <b className="block font-semibold break-words">{e.message}</b>
      <span className="block text-[15px] leading-5 break-words text-body">{e.kind === 'server' ? 'Server' : 'App'}{e.page ? `, page ${e.page}` : ''}{e.role ? `, ${e.role}` : ''}</span>
      <span className="block text-[13px] text-muted">{e.times} {e.times === 1 ? 'time' : 'times'}, last {when(e.last_at)}</span>
    </span>
    {children}
  </li>
)
