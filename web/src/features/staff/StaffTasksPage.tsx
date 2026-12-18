/** Port of staff_tasks_page.dart (/staff/tasks-board): list, accept/complete/reject, owner assigns. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ListPlus, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { api, ApiError, bizPath } from '@/api/client'
import { useBusinessId, useIsOwnerLike } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, EmptyState, ErrorState, Input, PageHeader, Select, Sheet, SkeletonList, toast } from '@/ui'

type Obj = Record<string, unknown>
const errText = (e: unknown, fb: string) => (e instanceof ApiError ? friendlyApiError(e) : fb)

export default function StaffTasksPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const owner = useIsOwnerLike()
  const [busy, setBusy] = useState(false)
  const [assign, setAssign] = useState(false)
  const [staffId, setStaffId] = useState('')
  const [taskType, setTaskType] = useState('general')
  const [ref, setRef] = useState('')
  const key = ['staff', bid, 'tasks'] as const
  const q = useQuery({ queryKey: key, enabled: !!bid, queryFn: async ({ signal }) => { const d = await api<Obj>(bizPath(bid, '/staff/tasks'), { signal }); return (d.items as Obj[] | undefined) ?? [] } })
  const users = useQuery({ queryKey: ['staff', bid, 'users'], enabled: !!bid && owner && assign, queryFn: () => api<Obj[]>(bizPath(bid, '/users')) })
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    if (busy) return
    setBusy(true)
    try { await fn(); toast.success(ok); await qc.invalidateQueries({ queryKey: key }) } catch (e) { toast.error(errText(e, 'Could not update task. Try again.')) } finally { setBusy(false) }
  }
  const items = q.data ?? []
  const create = () => {
    if (!staffId) return
    void act(async () => {
      await api(bizPath(bid, '/staff/tasks'), { method: 'POST', body: { staff_id: staffId, task_type: taskType.trim() || 'general', ...(ref.trim() ? { reference_id: ref.trim() } : {}) } })
      setAssign(false); setRef('')
    }, 'Task assigned')
  }
  const actions = (
    <>
      {owner && <Button small variant="ghost" aria-label="Assign task" disabled={busy || q.isLoading} icon={<ListPlus className="size-4" />} onClick={() => setAssign(true)}>Assign</Button>}
      <Button small variant="ghost" aria-label="Refresh" disabled={q.isLoading} icon={<RefreshCw className="size-4" />} onClick={() => void q.refetch()} />
    </>
  )
  return (
    <div data-testid="staff-tasks-page">
      <PageHeader title="Staff tasks" actions={actions} />
      {q.isLoading ? <SkeletonList rows={4} />
        : q.isError ? <ErrorState message="Could not load tasks. Check your connection, then retry." onRetry={() => void q.refetch()} />
        : items.length === 0 ? <EmptyState title="No tasks assigned" message={owner ? 'Assign a task to staff, or refresh to check again.' : 'When a task is assigned to you, it will show here.'} action={owner ? <Button onClick={() => setAssign(true)}>Assign task</Button> : <Button onClick={() => void q.refetch()}>Refresh</Button>} />
        : (
          <div className="flex flex-col gap-3">
            {items.map((t) => {
              const id = String(t.id ?? ''), status = String(t.status ?? '')
              const open = status === 'assigned' || status === 'accepted'
              return (
                <Card key={id} className="p-4" data-testid="staff-task">
                  <p className="font-extrabold">{String(t.task_type ?? 'task')} · {status}</p>
                  <p className="text-body">staff {String(t.staff_id ?? '')}{t.reference_id ? ` · ref ${String(t.reference_id)}` : ''}</p>
                  {open && !busy && (
                    <div className="mt-2 flex gap-2">
                      {status === 'assigned' && <Button small variant="ghost" onClick={() => void act(() => api(bizPath(bid, `/staff/tasks/${id}/accept`), { method: 'POST', body: {} }), 'Task accepted')}>Accept</Button>}
                      <Button small variant="ghost" onClick={() => void act(() => api(bizPath(bid, `/staff/tasks/${id}/complete`), { method: 'POST', body: { rejected: false } }), 'Task completed')}>Done</Button>
                      <Button small variant="ghost" onClick={() => void act(() => api(bizPath(bid, `/staff/tasks/${id}/complete`), { method: 'POST', body: { rejected: true } }), 'Task rejected')}>Reject</Button>
                    </div>
                  )}
                </Card>
              )
            })}
          </div>
        )}
      <Sheet open={assign} onClose={() => setAssign(false)} title="Assign task" footer={<Button block disabled={!staffId} loading={busy} onClick={create}>Create</Button>}>
        <div className="flex flex-col gap-3">
          <Select label="Staff" value={staffId} onChange={(e) => setStaffId(e.target.value)} placeholder="Select staff"
            options={(users.data ?? []).map((u) => ({ value: String(u.id), label: String(u.full_name ?? u.email ?? u.id) }))} />
          <Input label="Task type" value={taskType} onChange={(e) => setTaskType(e.target.value)} />
          <Input label="Reference (optional)" value={ref} onChange={(e) => setRef(e.target.value)} />
        </div>
      </Sheet>
    </div>
  )
}
