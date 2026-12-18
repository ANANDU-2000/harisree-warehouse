/** Ports of staff_checklist_page.dart, daily_usage_page.dart, owner_tasks_page.dart. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { ApiError, api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { formatStockQtyForUnit } from '@/features/stock/stockList'
import { Button, Card, Chip, EmptyState, ErrorState, Input, PageHeader, SkeletonList, toast } from '@/ui'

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
    <div data-testid="checklist-page">
      <PageHeader title="My tasks" subtitle="Complete these first" />
      {today.isLoading ? <SkeletonList rows={5} /> : today.isError ? <ErrorState message={friendlyApiError(today.error)} onRetry={() => void today.refetch()} />
        : tasks.length === 0 ? <EmptyState title="No tasks configured" message="Ask the owner to set Morning / Midday / Evening tasks." action={<Button onClick={() => void today.refetch()}>Refresh</Button>} />
        : <>
          <div className="mb-1 h-1.5 overflow-hidden rounded bg-surface2"><div className="h-full bg-primary" style={{ width: `${p.pct}%` }} /></div>
          <p className="mb-2 font-extrabold" data-testid="checklist-progress">{p.done} / {p.total} complete · {p.pct}%</p>
          <div className="mb-3 flex gap-2" role="tablist">{SLOTS.map((x) => <Chip key={x} selected={slot === x} onClick={() => setSlot(x)}>{cap(x)}</Chip>)}</div>
          {tasks.filter((t) => t.slot === slot).length === 0 ? <EmptyState title={`No ${cap(slot)} tasks`} message="Ask the owner to add tasks for this slot." />
            : <ul className="space-y-2">{tasks.filter((t) => t.slot === slot).map((t) => {
              const id = `${s(t.slot)}:${s(t.task_key)}`; const done = t.completed === true || opt.has(id)
              return (<li key={id}><label className={`flex min-h-14 items-center gap-3 rounded-lg border p-3 ${done ? 'border-primary bg-primary-soft' : 'border-border bg-card'}`} data-testid="checklist-task">
                <span className={`min-w-0 flex-1 ${done ? 'font-semibold text-body line-through' : 'font-extrabold'}`}>{s(t.label)}</span>
                <input type="checkbox" className="size-6" aria-label={s(t.label)} checked={done} disabled={done || busy.has(id)} onChange={() => void complete(t)} /></label></li>)
            })}</ul>}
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
    <div data-testid="usage-page">
      <PageHeader title="Log today's usage" />
      {usage.isLoading ? <SkeletonList rows={6} /> : usage.isError ? <ErrorState message="Unable to load data" onRetry={() => void usage.refetch()} />
        : lines.length === 0 ? <EmptyState title="Nothing to log today" message="All items are up to date — no usage lines pending." action={<Button onClick={() => nav('/stock')}>Open stock</Button>} />
        : <>
          {Number(usage.data?.missing_count ?? 0) > 0 && <p className="mb-3 rounded-lg bg-warning-bg p-3 font-semibold">{s(usage.data?.missing_count)} items still need usage logged</p>}
          <ul className="space-y-2">{lines.map((l) => { const id = s(l.item_id); const unit = s(l.unit); return (
            <li key={id} data-testid="usage-line"><Card className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1"><span className="block font-extrabold">{s(l.item_name)}</span><span className="block text-body">Open {formatStockQtyForUnit(unit, Number(l.opening_qty ?? 0))} · Bought {formatStockQtyForUnit(unit, Number(l.purchased_qty ?? 0))} {unit}</span></div>
              <div className="w-28"><Input label="Used" value={used[id] ?? ''} inputMode="decimal" onChange={(e) => { setUsed((u) => ({ ...u, [id]: e.target.value })); setErr(null) }} /></div>
            </Card></li>) })}</ul>
          {err && <p role="alert" className="mt-3 rounded-lg bg-error-bg p-3 font-semibold text-error">{err}</p>}
          <div className="mt-3"><Button block loading={save.isPending} onClick={submit}>Save usage</Button></div>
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
    <div data-testid="owner-tasks-page">
      <PageHeader title="Staff tasks" actions={tab === 'Arrange list' && <Button small loading={save.isPending} disabled={!dirty} onClick={doSave}>Save</Button>} />
      <div className="mb-3 flex gap-2" role="tablist">{(['Arrange list', 'Check today'] as const).map((t) => <Chip key={t} selected={tab === t} onClick={() => setTab(t)}>{t}</Chip>)}</div>
      {tab === 'Arrange list' ? (templates.isLoading ? <SkeletonList rows={5} /> : templates.isError ? <ErrorState message="Could not load task templates" onRetry={() => void templates.refetch()} /> : (
        <div className="space-y-4">
          <p className="text-body">These tasks appear on every staff phone (Morning / Midday / Evening).</p>
          {SLOTS.map((slot) => (
            <section key={slot} data-testid={`slot-${slot}`}>
              <div className="mb-1 flex items-center"><h2 className="flex-1 font-extrabold">{cap(slot)}</h2><Button small variant="secondary" icon={<Plus className="size-4" />} onClick={() => { setDraft((d) => [...d, { slot, taskKey: '', label: '' }]); setDirty(true) }}>Add</Button></div>
              <div className="space-y-2">{draft.map((t, i) => t.slot !== slot ? null : (
                <div key={i} className="flex items-end gap-2"><div className="flex-1"><Input label="Task label" value={t.label} onChange={(e) => edit(i, e.target.value)} /></div>
                  <button aria-label="Remove" className="grid size-12 place-items-center" onClick={() => { setDraft((d) => d.filter((_, k) => k !== i)); setDirty(true) }}><Trash2 className="size-5" /></button></div>))}</div>
            </section>))}
          <Button block loading={save.isPending} onClick={doSave}>Save task list for all staff</Button>
        </div>)) : (
        <div className="space-y-3">
          {summary.isError ? <ErrorState message="Could not load team progress" onRetry={() => void summary.refetch()} /> : summary.data && (
            <Card className="p-3.5" data-testid="team-progress"><div className="text-lg font-extrabold">Team progress {Number(summary.data.completion_pct ?? 0).toFixed(0)}%</div><div className="text-body">Completed {Number(summary.data.tasks_completed ?? 0)} / {Number(summary.data.tasks_total ?? 0)} task keys today</div></Card>)}
          <h2 className="font-extrabold">Your checklist today</h2>
          {((today.data?.tasks as Obj[]) ?? []).length === 0 ? <EmptyState title="No tasks for today" message="Save a Morning / Midday / Evening list in Arrange first." action={<Button onClick={() => setTab('Arrange list')}>Edit task list</Button>} />
            : <ul className="space-y-2">{((today.data?.tasks as Obj[]) ?? []).map((t) => (
              <li key={`${s(t.slot)}:${s(t.task_key)}`}><label className="flex min-h-14 items-center gap-3 rounded-lg border border-border bg-card p-3"><span className="flex-1"><span className="block font-extrabold">{s(t.label)}</span><span className="block text-body">{cap(s(t.slot))}</span></span>
                <input type="checkbox" className="size-6" aria-label={s(t.label)} checked={t.completed === true} disabled={t.completed === true} onChange={() => doneComplete.mutate(t)} /></label></li>))}</ul>}
        </div>)}
    </div>
  )
}
