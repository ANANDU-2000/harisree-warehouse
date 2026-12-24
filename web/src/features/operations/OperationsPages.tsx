/** Ports of staff_checklist_page.dart, daily_usage_page.dart, owner_tasks_page.dart. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from '@/ui/icons'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { formatStockQtyForUnit } from '@/features/stock/stockList'
import { Button, EmptyState, ErrorState, ListCard, PageHeader, RowText, SectionTitle, Segmented, SkeletonList, StickyActions, toast } from '@/ui'

type Obj = Record<string, unknown>
const s = (v: unknown) => (v == null ? '' : String(v))
export const SLOTS = ['morning', 'midday', 'evening'] as const
const cap = (x: string) => x[0]!.toUpperCase() + x.slice(1)
const op = (bid: string, p: string) => bizPath(bid, `/operations${p}`)

export const checklistProgress = (tasks: Obj[], optimistic: Set<string>) => {
  const done = tasks.filter((t) => t.completed === true || optimistic.has(`${s(t.slot)}:${s(t.task_key)}`)).length
  return { done, total: tasks.length, pct: tasks.length ? Math.round((done / tasks.length) * 100) : 0 }
}

export function ChecklistPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const [slot, setSlot] = useState<(typeof SLOTS)[number]>('morning')
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [opt, setOpt] = useState<Set<string>>(new Set())
  const today = useQuery({ queryKey: ['ops', bid, 'checklist'], enabled: !!bid, queryFn: ({ signal }) => api<Obj>(op(bid, '/checklist/today'), { signal }) })
  const tasks = ((today.data?.tasks as Obj[]) ?? []).filter((t) => t && typeof t === 'object')
  const complete = async (t: Obj) => {
    const key = s(t.task_key); const id = `${s(t.slot)}:${key}`
    if (!key || t.completed === true || busy.has(id)) return
    setBusy((b) => new Set(b).add(id)); setOpt((o) => new Set(o).add(id))
    try {
      await api(op(bid, `/checklist/${s(t.slot)}/complete`), { method: 'POST', body: { task_key: key } })
      await qc.invalidateQueries({ queryKey: ['ops', bid] })
    } catch (e) {
      setOpt((o) => { const n = new Set(o); n.delete(id); return n })
      if (e instanceof ApiError && e.status === 409) void qc.invalidateQueries({ queryKey: ['ops', bid] })
      else toast.error(friendlyApiError(e))
    } finally { setBusy((b) => { const n = new Set(b); n.delete(id); return n }) }
  }
  const p = checklistProgress(tasks, opt)
  return (
    <div data-testid="checklist-page" className="mx-auto max-w-3xl">
      <PageHeader title="My tasks" />
      {today.isLoading ? <SkeletonList rows={5} /> : today.isError ? <ErrorState message={friendlyApiError(today.error)} onRetry={() => void today.refetch()} />
        : tasks.length === 0 ? <EmptyState title="No tasks configured" message="Ask the owner to set Morning / Midday / Evening tasks." action={<Button onClick={() => void today.refetch()}>Refresh</Button>} />
        : <>
          <p className="mb-1.5 text-sm font-semibold" data-testid="checklist-progress">{p.done} / {p.total} complete · {p.pct}%</p>
          <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-surface2"><div className="h-full rounded-full bg-primary" style={{ width: `${p.pct}%` }} /></div>
          <Segmented className="mb-3" label="Time of day" value={slot} options={SLOTS.map((x) => [x, cap(x)] as const)} onChange={setSlot} />
          {tasks.filter((t) => t.slot === slot).length === 0 ? <EmptyState title={`No ${cap(slot)} tasks`} message="Ask the owner to add tasks for this slot." />
            : <ListCard>{tasks.filter((t) => t.slot === slot).map((t) => {
              const id = `${s(t.slot)}:${s(t.task_key)}`; const done = t.completed === true || opt.has(id)
              return (<li key={id}><label className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2 hover:bg-surface2" data-testid="checklist-task">
                <input type="checkbox" className="size-6 shrink-0" aria-label={s(t.label)} checked={done} disabled={done || busy.has(id)} onChange={() => void complete(t)} />
                <span className={`min-w-0 flex-1 text-[15px] ${done ? 'text-muted line-through' : 'font-semibold text-text'}`}>{s(t.label)}</span></label></li>)
            })}</ListCard>}
        </>}
    </div>
  )
}

export function UsagePage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const nav = useNavigate()
  const usage = useQuery({ queryKey: ['ops', bid, 'usage'], enabled: !!bid, queryFn: ({ signal }) => api<Obj>(op(bid, '/usage/today'), { signal }) })
  const lines = (((usage.data?.lines ?? usage.data?.items ?? usage.data?.usage_lines ?? usage.data?.data) as Obj[]) ?? []).filter((l) => l && typeof l === 'object')
  const [used, setUsed] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setUsed((u) => { const n = { ...u }; for (const l of lines) { const id = s(l.item_id); if (!(id in n)) n[id] = l.logged === true ? s(l.used_qty ?? 0) : '' } return n }) }, [usage.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: (payload: Obj[]) => api(op(bid, '/usage/today'), { method: 'POST', body: { lines: payload } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['ops', bid] }); toast.success('Usage saved'); nav(-1) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const submit = () => {
    const payload = lines.flatMap((l) => { const raw = (used[s(l.item_id)] ?? '').trim(); const v = Number(raw); return raw && Number.isFinite(v) && v >= 0 ? [{ item_id: s(l.item_id), used_qty: v }] : [] })
    if (!payload.length) { setErr('Enter used quantity for at least one item'); return }
    setErr(null); save.mutate(payload)
  }
  return (
    <div data-testid="usage-page" className="mx-auto max-w-3xl">
      <PageHeader title="Log today's usage" />
      {usage.isLoading ? <SkeletonList rows={6} /> : usage.isError ? <ErrorState message="Unable to load data" onRetry={() => void usage.refetch()} />
        : lines.length === 0 ? <EmptyState title="Nothing to log today" message="All items are up to date — no usage lines pending." action={<Button onClick={() => nav('/stock')}>Open stock</Button>} />
        : <>
          {Number(usage.data?.missing_count ?? 0) > 0 && <p className="mb-3 rounded-xl border border-border-strong bg-white text-text px-4 py-3 text-sm font-semibold">{s(usage.data?.missing_count)} items still need usage logged</p>}
          <ListCard className="mb-3">{lines.map((l) => { const id = s(l.item_id); const unit = s(l.unit); return (
            <li key={id} data-testid="usage-line" className="flex min-h-16 items-center gap-3 px-4 py-2">
              <RowText wrap title={s(l.item_name)} sub={`Open ${formatStockQtyForUnit(unit, Number(l.opening_qty ?? 0))} · Bought ${formatStockQtyForUnit(unit, Number(l.purchased_qty ?? 0))} ${unit}`} />
              <input aria-label={`Used ${s(l.item_name)}`} placeholder="Used" className="field !w-20 shrink-0 text-right" value={used[id] ?? ''} inputMode="decimal" onChange={(e) => { setUsed((u) => ({ ...u, [id]: e.target.value })); setErr(null) }} />
            </li>) })}</ListCard>
          {err && <p role="alert" className="mb-3 rounded-xl bg-error-bg px-4 py-3 text-sm font-semibold text-error">{err}</p>}
          <StickyActions><Button block loading={save.isPending} onClick={submit}>Save usage</Button></StickyActions>
        </>}
    </div>
  )
}

interface Draft { slot: (typeof SLOTS)[number]; taskKey: string; label: string }
export function OwnerTasksPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const [tab, setTab] = useState<'Arrange list' | 'Check today'>('Arrange list')
  const templates = useQuery({ queryKey: ['ops', bid, 'templates'], enabled: !!bid, queryFn: ({ signal }) => api<Obj[]>(op(bid, '/checklist/templates'), { signal }) })
  const summary = useQuery({ queryKey: ['ops', bid, 'summary'], enabled: !!bid && tab === 'Check today', queryFn: ({ signal }) => api<Obj>(op(bid, '/checklist/summary'), { signal }) })
  const today = useQuery({ queryKey: ['ops', bid, 'checklist'], enabled: !!bid && tab === 'Check today', queryFn: ({ signal }) => api<Obj>(op(bid, '/checklist/today'), { signal }) })
  const [draft, setDraft] = useState<Draft[]>([])
  const [dirty, setDirty] = useState(false)
  useEffect(() => { if (templates.data && !dirty) setDraft(templates.data.map((r) => ({ slot: (s(r.slot) as Draft['slot']) || 'morning', taskKey: s(r.task_key), label: s(r.label) }))) }, [templates.data, dirty])
  const save = useMutation({
    mutationFn: (tasks: Obj[]) => api(op(bid, '/checklist/templates'), { method: 'PUT', body: { tasks } }),
    onSuccess: () => { setDirty(false); void qc.invalidateQueries({ queryKey: ['ops', bid] }); toast.success('Staff task list saved') },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const doSave = () => {
    const tasks = draft.map((t, i) => ({ t, i })).filter(({ t }) => t.label.trim()).map(({ t, i }) => ({ slot: t.slot, ...(t.taskKey ? { task_key: t.taskKey } : {}), label: t.label.trim(), sort_order: i + 1 }))
    if (!tasks.length) { toast.error('Add at least one task'); return }
    save.mutate(tasks)
  }
  const edit = (i: number, label: string) => { setDraft((d) => d.map((t, k) => (k === i ? { ...t, label } : t))); setDirty(true) }
  const doneComplete = useMutation({
    mutationFn: (t: Obj) => api(op(bid, `/checklist/${s(t.slot)}/complete`), { method: 'POST', body: { task_key: s(t.task_key) } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['ops', bid] }) }, onError: (e) => toast.error(friendlyApiError(e)),
  })
  return (
    <div data-testid="owner-tasks-page" className="mx-auto max-w-3xl">
      <PageHeader title="Staff tasks" />
      <Segmented className="mb-3" label="View" value={tab} options={[['Arrange list', 'Arrange list'], ['Check today', 'Check today']] as const} onChange={setTab} />
      {tab === 'Arrange list' ? (templates.isLoading ? <SkeletonList rows={5} /> : templates.isError ? <ErrorState message="Could not load task templates" onRetry={() => void templates.refetch()} /> : (
        <div className="space-y-4">
          <p className="px-1 text-sm text-muted">These tasks appear on every staff phone.</p>
          {SLOTS.map((slot) => (
            <section key={slot} data-testid={`slot-${slot}`} className="overflow-hidden rounded-2xl border border-border bg-card">
              <div className="flex min-h-12 items-center bg-surface2 pr-1 pl-4"><h2 className="flex-1 text-[15px] font-bold">{cap(slot)}</h2><Button small variant="ghost" className="px-3" icon={<Plus className="size-4" />} onClick={() => { setDraft((d) => [...d, { slot, taskKey: '', label: '' }]); setDirty(true) }}>Add</Button></div>
              {draft.every((t) => t.slot !== slot) && <p className="px-4 py-3 text-sm text-muted">No tasks yet</p>}
              {draft.map((t, i) => t.slot !== slot ? null : (
                <div key={i} className="flex items-center border-t border-border pr-1 pl-4 focus-within:bg-primary-soft"><input aria-label="Task label" placeholder="What should staff do?" value={t.label} onChange={(e) => edit(i, e.target.value)} className="min-h-12 min-w-0 flex-1 bg-transparent text-base text-text outline-none placeholder:text-muted" />
                  <button type="button" aria-label="Remove" className="grid size-11 shrink-0 place-items-center text-muted hover:text-error" onClick={() => { setDraft((d) => d.filter((_, k) => k !== i)); setDirty(true) }}><Trash2 className="size-5" /></button></div>))}
            </section>))}
          <StickyActions><Button block loading={save.isPending} disabled={!dirty} onClick={doSave}>Save task list for all staff</Button></StickyActions>
        </div>)) : (
        <div className="space-y-3">
          {summary.isError ? <ErrorState message="Could not load team progress" onRetry={() => void summary.refetch()} /> : summary.data && (
            <section className="rounded-2xl border border-border bg-card p-4" data-testid="team-progress"><p className="text-lg font-bold">Team progress {Number(summary.data.completion_pct ?? 0).toFixed(0)}%</p><div className="my-2 h-1.5 overflow-hidden rounded-full bg-surface2"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Number(summary.data.completion_pct ?? 0))}%` }} /></div><p className="text-sm text-muted">{Number(summary.data.tasks_completed ?? 0)} of {Number(summary.data.tasks_total ?? 0)} tasks completed today</p></section>)}
          <SectionTitle>Your checklist today</SectionTitle>
          {((today.data?.tasks as Obj[]) ?? []).length === 0 ? <EmptyState title="No tasks for today" message="Save a Morning / Midday / Evening list in Arrange first." action={<Button onClick={() => setTab('Arrange list')}>Edit task list</Button>} />
            : <ListCard>{((today.data?.tasks as Obj[]) ?? []).map((t) => (
              <li key={`${s(t.slot)}:${s(t.task_key)}`}><label className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2 hover:bg-surface2">
                <input type="checkbox" className="size-6 shrink-0" aria-label={s(t.label)} checked={t.completed === true} disabled={t.completed === true} onChange={() => doneComplete.mutate(t)} /><RowText wrap title={s(t.label)} sub={cap(s(t.slot))} /></label></li>))}</ListCard>}
        </div>)}
    </div>
  )
}
