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
import { Pencil } from '@/ui/icons'
import { Button, EmptyState, ErrorState, formatDateTime, HeaderAction, Input, ListCard, PageHeader, RowText, SectionTitle, Segmented, Select, Sheet, SkeletonList, StatStrip, confirm, toast } from '@/ui'
import { deleteUser, patchUser, resetPassword, usersKey, type Obj } from './usersApi'
import { OrderPeople } from './OrderPeople'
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

  const action = (label: string, sub: string, run: () => void, danger?: boolean) => <li><button type="button" aria-label={label} onClick={run} className="block min-h-14 w-full px-4 py-2.5 text-left hover:bg-surface2 active:bg-surface2"><span className={`block text-[15px] font-semibold ${danger ? 'text-error' : 'text-text'}`}>{label}</span><span className="block text-sm text-muted">{sub}</span></button></li>
  return (
    <div data-testid="user-profile-page" className="mx-auto max-w-3xl">
      <PageHeader title={s(u.name) || s(u.email)} subtitle={`${s(u.role)} · ${userStatus(u)}`} back={<BackBtn to="/settings/users" />} actions={canAdmin && <HeaderAction variant="secondary" className="max-tablet:border-0 max-tablet:shadow-none" label="Edit" icon={<Pencil className="size-5" />} onClick={() => setEdit(true)} />} />
      <Segmented className="mb-3" label="User section" value={tab} options={(['Overview', 'Activity', 'Permissions'] as const).map((t) => [t, t] as const)} onChange={setTab} />
      {tab === 'Overview' && (
        <div>
          <StatStrip data-testid="user-kpis" items={([['Purchases', stats.purchases_total], ['Stock updates', stats.stock_edits_total], ['Items created', stats.items_created_total], ['Scans', stats.scans_total]] as [string, unknown][]).map(([label, v]) => ({ label, value: Number(v ?? 0) }))} />
          <ListCard className="mt-3">
            {([['Email', s(u.email)], ['Phone', s(u.phone)], ['Status', userStatus(u)], ['Last login', u.last_login_at != null ? formatDateTime(s(u.last_login_at)) : ''], ['Notes', s(u.notes)]] as const).filter(([, v]) => v).map(([k, v]) => (
              <li key={k} className="flex min-h-12 items-center justify-between gap-4 px-4 py-2.5 text-[15px]"><span className="shrink-0 text-muted">{k}</span><span className="min-w-0 text-right font-medium break-words text-text">{v}</span></li>))}
          </ListCard>
          {(me?.role === 'owner' || me?.role === 'admin') && active && <div className="mt-3 overflow-hidden rounded-2xl border border-border bg-card"><OrderPeople bid={bid} only={userId} /></div>}
          {canAdmin && !isOwnerRole && (
            <>
              <SectionTitle>Account</SectionTitle>
              <ListCard>
                {action('Reset password', 'Makes a new password and copies it', () => void reset())}
                {action(active ? 'Deactivate' : 'Activate', active ? 'Stops sign-in, keeps the history' : 'Lets this user sign in again', () => patch.mutate({ is_active: !active }))}
                {action(blocked ? 'Unblock' : 'Block', blocked ? 'Removes the block' : 'Locks the account right away', () => patch.mutate({ is_blocked: !blocked }))}
                {action('Delete', 'Deactivates the user, audit history is kept', () => void remove(), true)}
              </ListCard>
            </>)}
        </div>)}
      {tab === 'Activity' && (act.isLoading ? <SkeletonList rows={5} /> : rows.length === 0 ? <EmptyState title="No activity" message="Nothing recorded in the last 30 days." /> : (
        <ListCard data-testid="user-activity">{rows.map((r, i) => <li key={i} className="flex min-h-14 items-center px-4 py-2.5"><RowText wrap title={`${staffActivityLabel(s(r.action_type))}${s(r.item_name) ? ' · ' + s(r.item_name) : ''}`} sub={formatDateTime(s(r.created_at))} /></li>)}</ListCard>))}
      {tab === 'Permissions' && (perms.isLoading ? <SkeletonList rows={5} /> : perms.isError ? <ErrorState message="Could not load permissions" onRetry={() => void perms.refetch()} /> : (
        <div className="space-y-3" data-testid="user-perms">
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">{PERMISSION_KEYS.map((k) => <label key={k} className="flex min-h-12 items-center gap-3 px-4 text-[15px]"><input type="checkbox" className="size-5" disabled={!canAdmin || isOwnerRole} checked={!!cur[k]} onChange={(e) => setDraft({ ...cur, [k]: e.target.checked })} /><span>{PERM_LABEL[k] ?? k}</span></label>)}</div>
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
    <Sheet open={open} onClose={onClose} title="Edit user" size="full">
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
