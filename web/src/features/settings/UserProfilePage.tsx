/** Port of user_profile_page.dart: Overview / Activity / Permissions + account actions. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId, useSession } from '@/auth/session'
import { PERMISSION_KEYS } from '@/auth/permissions'
import { staffActivityLabel } from '@/features/staff/StaffHomePage'
import { BackBtn } from '@/features/contacts/BackBtn'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, Chip, EmptyState, ErrorState, formatDateTime, Input, PageHeader, Select, Sheet, SkeletonList, confirm, toast } from '@/ui'
import { deleteUser, patchUser, resetPassword, usersKey, type Obj } from './usersApi'
import { userStatus } from './UsersPage'

const s = (v: unknown) => (v == null ? '' : String(v))
const PERM_LABEL: Record<string, string> = { stock_edit: 'Edit stock', purchase_create: 'Create purchases', purchase_edit: 'Edit purchases', barcode_print: 'Print barcodes', reports_access: 'View reports', export_access: 'Export data', user_manage: 'Manage users', delete_access: 'Delete records', analytics_access: 'View analytics' }

export default function UserProfilePage() {
  const { userId = '' } = useParams()
  const bid = useBusinessId()
  const me = useSession((x) => x.business)
  const canAdmin = me?.role === 'owner' || me?.role === 'admin' || !!me?.permissions?.user_manage
  const qc = useQueryClient()
  const nav = useNavigate()
  const [tab, setTab] = useState<'Overview' | 'Activity' | 'Permissions'>('Overview')
  const [edit, setEdit] = useState(false)
  const [draft, setDraft] = useState<Record<string, boolean> | null>(null)
  const refresh = () => { void qc.invalidateQueries({ queryKey: usersKey(bid) }) }

  const user = useQuery({ queryKey: [...usersKey(bid), userId], enabled: !!bid && !!userId, queryFn: ({ signal }) => api<Obj>(bizPath(bid, `/users/${userId}`), { signal }) })
  const act = useQuery({ queryKey: [...usersKey(bid), userId, 'activity'], enabled: tab === 'Activity', queryFn: ({ signal }) => api<Obj[]>(bizPath(bid, '/activity-log'), { signal, query: { user_id: userId, days: 30, per_page: 100 } }) })
  const perms = useQuery({ queryKey: [...usersKey(bid), userId, 'perms'], enabled: tab === 'Permissions', queryFn: ({ signal }) => api<Obj>(bizPath(bid, `/users/${userId}/permissions`), { signal }) })
  const savePerms = useMutation({ mutationFn: (p: Record<string, boolean>) => api<Obj>(bizPath(bid, `/users/${userId}/permissions`), { method: 'PATCH', body: { permissions: p } }), onSuccess: () => { toast.success('Permissions saved'); setDraft(null); void perms.refetch() }, onError: (e) => toast.error(friendlyApiError(e)) })
  const patch = useMutation({ mutationFn: (b: Obj) => patchUser(bid, userId, b), onSuccess: () => { refresh() }, onError: (e) => toast.error(friendlyApiError(e)) })

  if (user.isLoading) return <SkeletonList rows={4} />
  if (user.isError) return <ErrorState message="Could not load user" onRetry={() => void user.refetch()} />
  const u = user.data
  if (!u) return <EmptyState title="User not found" message="This account may have been removed, or the link is out of date." action={<Button onClick={() => nav('/settings/users')}>Back to users</Button>} />
  const blocked = u.is_blocked === true
  const active = u.is_active === true && !blocked
  const stats = (u.stats ?? {}) as Obj
  const isOwnerRole = s(u.role) === 'owner'
  const rows: Obj[] = Array.isArray(act.data) ? act.data : []

  const reset = async () => {
    if (!(await confirm({ title: 'Reset password?', message: 'A new password will be generated.', confirmLabel: 'Reset' }))) return
    try { const r = await resetPassword(bid, userId); toast.success(`New password: ${s(r.new_password)}`); void navigator.clipboard?.writeText(s(r.new_password)) } catch (e) { toast.error(friendlyApiError(e)) }
  }
  const remove = async () => {
    if (!(await confirm({ title: 'Delete user?', message: 'User will be deactivated. Audit history is kept.', confirmLabel: 'Delete', danger: true }))) return
    try { await deleteUser(bid, userId); refresh(); nav('/settings/users', { replace: true }) } catch (e) { toast.error(friendlyApiError(e)) }
  }
  const effective = (perms.data?.permissions ?? {}) as Record<string, boolean>
  const cur = draft ?? effective

  return (
    <div data-testid="user-profile-page">
      <PageHeader title={s(u.name) || s(u.email)} subtitle={`${s(u.role)} · ${userStatus(u)}`} back={<BackBtn to="/settings/users" />} actions={canAdmin && <Button small variant="secondary" onClick={() => setEdit(true)}>Edit</Button>} />
      <div className="mb-3 flex gap-2">{(['Overview', 'Activity', 'Permissions'] as const).map((t) => <Chip key={t} selected={tab === t} onClick={() => setTab(t)}>{t}</Chip>)}</div>
      {tab === 'Overview' && (
        <div className="space-y-3">
          <Card className="grid grid-cols-2 gap-3 p-3.5" data-testid="user-kpis">
            {([['Purchases', stats.purchases_total], ['Stock updates', stats.stock_edits_total], ['Items created', stats.items_created_total], ['Scans', stats.scans_total]] as [string, unknown][]).map(([l, v]) => <div key={l}><div className="text-sm text-muted">{l}</div><div className="font-extrabold">{Number(v ?? 0)}</div></div>)}
          </Card>
          <Card className="space-y-1 p-3.5"><div>{s(u.email)}</div><div>{s(u.phone)}</div>{u.last_login_at != null && <div className="text-body">Last login {formatDateTime(s(u.last_login_at))}</div>}</Card>
          {s(u.notes) && <Card className="p-3.5"><div className="text-sm font-bold text-muted uppercase">Notes</div>{s(u.notes)}</Card>}
          {canAdmin && !isOwnerRole && (
            <div className="flex flex-wrap gap-2">
              <Button small variant="secondary" onClick={() => void reset()}>Reset password</Button>
              <Button small variant="secondary" onClick={() => patch.mutate({ is_active: !active })}>{active ? 'Deactivate' : 'Activate'}</Button>
              <Button small variant="secondary" onClick={() => patch.mutate({ is_blocked: !blocked })}>{blocked ? 'Unblock' : 'Block'}</Button>
              <Button small variant="danger" onClick={() => void remove()}>Delete</Button>
            </div>)}
        </div>)}
      {tab === 'Activity' && (act.isLoading ? <SkeletonList rows={5} /> : rows.length === 0 ? <EmptyState title="No activity" message="Nothing recorded in the last 30 days." /> : (
        <ul className="space-y-2" data-testid="user-activity">{rows.map((r, i) => <li key={i}><Card className="p-3"><span className="block font-semibold">{staffActivityLabel(s(r.action_type))}{s(r.item_name) ? ' · ' + s(r.item_name) : ''}</span><span className="block text-body">{formatDateTime(s(r.created_at))}</span></Card></li>)}</ul>))}
      {tab === 'Permissions' && (perms.isLoading ? <SkeletonList rows={5} /> : perms.isError ? <ErrorState message="Could not load permissions" onRetry={() => void perms.refetch()} /> : (
        <div className="space-y-1" data-testid="user-perms">
          {PERMISSION_KEYS.map((k) => <label key={k} className="flex min-h-12 items-center gap-3"><input type="checkbox" className="size-5" disabled={!canAdmin || isOwnerRole} checked={!!cur[k]} onChange={(e) => setDraft({ ...cur, [k]: e.target.checked })} /><span>{PERM_LABEL[k] ?? k}</span></label>)}
          {canAdmin && !isOwnerRole && <Button block loading={savePerms.isPending} disabled={!draft} onClick={() => draft && savePerms.mutate(draft)}>Save permissions</Button>}
        </div>))}
      <EditUser open={edit} u={u} onClose={() => setEdit(false)} onSaved={refresh} />
    </div>
  )
}

function EditUser({ open, u, onClose, onSaved }: { open: boolean; u: Obj; onClose: () => void; onSaved: () => void }) {
  const bid = useBusinessId()
  const [name, setName] = useState(s(u.name))
  const [email, setEmail] = useState(s(u.email))
  const [phone, setPhone] = useState(s(u.phone))
  const [role, setRole] = useState(s(u.role) || 'staff')
  const save = useMutation({
    mutationFn: () => patchUser(bid, s(u.id), { full_name: name.trim(), email: email.trim().toLowerCase(), phone: phone.trim(), ...(s(u.role) !== 'owner' ? { role } : {}) }),
    onSuccess: () => { onSaved(); toast.success('Saved'); onClose() },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  return (
    <Sheet open={open} onClose={onClose} title="Edit user">
      <div className="space-y-3">
        <Input label="Full name" value={name} onChange={(e) => setName(e.target.value)} />
        <Input label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
        {s(u.role) !== 'owner' && <Select label="Role" value={role} onChange={(e) => setRole(e.target.value)} options={[{ value: 'staff', label: 'Staff' }, { value: 'manager', label: 'Manager' }, { value: 'admin', label: 'Admin' }]} />}
        <Button block loading={save.isPending} onClick={() => save.mutate()}>Save changes</Button>
      </div>
    </Sheet>
  )
}
