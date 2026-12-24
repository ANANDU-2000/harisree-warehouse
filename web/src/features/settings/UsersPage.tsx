/** Port of user_management_page.dart: list, filter, add, bulk actions. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Plus } from '@/ui/icons'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useBusinessId } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { avatarColor, initials } from '@/features/contacts/contactsApi'
import { Button, Chip, EmptyState, ErrorState, Input, ListCard, PageHeader, RowText, SearchField, Select, Sheet, SkeletonList, StatusBadge, Textarea, confirm, toast } from '@/ui'
import { bulkUsers, createUser, useUsers, usersKey, validateUserForm, type Obj } from './usersApi'

const s = (v: unknown) => (v == null ? '' : String(v))
export const userStatus = (u: Obj) => (u.is_blocked === true ? 'Blocked' : u.is_active === false ? 'Inactive' : 'Active')

function AddUser({ open, onClose }: { open: boolean; onClose: () => void }) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const [f, setF] = useState({ name: '', email: '', phone: '', role: 'staff', password: '', notes: '' })
  const [active, setActive] = useState(true)
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [creds, setCreds] = useState<{ email: string; password: string } | null>(null)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const create = useMutation({
    mutationFn: () => createUser(bid, { full_name: f.name.trim(), email: f.email.trim().toLowerCase(), phone: f.phone.trim(), role: f.role, is_active: active, ...(f.password.trim() ? { password: f.password.trim() } : {}), ...(f.notes.trim() ? { notes: f.notes.trim() } : {}) }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: usersKey(bid) })
      const pwd = s(r.generated_password) || f.password.trim()
      if (pwd) setCreds({ email: s(r.login_email) || f.email.trim(), password: pwd })
      else { toast.success('User created'); onClose() }
    },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  if (creds) return (
    <Sheet open={open} onClose={() => { setCreds(null); onClose() }} title="Share credentials">
      <div className="space-y-2" data-testid="user-creds"><p>Login email: <b>{creds.email}</b></p><p>Password: <b>{creds.password}</b></p>
        <Button block onClick={() => { void navigator.clipboard?.writeText(`Harisree workspace login\nEmail: ${creds.email}\nPassword: ${creds.password}`); toast.success('Credentials copied') }}>Copy credentials</Button></div>
    </Sheet>)
  return (
    <Sheet open={open} onClose={onClose} title="Add user" size="full">
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); const v = validateUserForm(f); setErrs(v); if (!Object.keys(v).length) create.mutate() }}>
        <Input label="Full name" value={f.name} onChange={set('name')} error={errs.name} />
        <Input label="Email" value={f.email} onChange={set('email')} error={errs.email} inputMode="email" />
        <Input label="Phone number" value={f.phone} onChange={set('phone')} error={errs.phone} inputMode="tel" />
        <Select label="Role" value={f.role} onChange={set('role')} options={[{ value: 'staff', label: 'Staff' }, { value: 'manager', label: 'Manager' }, { value: 'admin', label: 'Admin' }]} />
        <Input label={f.role === 'staff' ? 'Password' : 'Password (optional)'} type="text" value={f.password} onChange={set('password')} error={errs.password} hint={f.role === 'staff' ? 'At least 8 characters' : 'Leave empty to generate a readable password'} />
        <Textarea label="Notes" value={f.notes} onChange={set('notes')} />
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={active} onChange={(e) => setActive(e.target.checked)} />Active</label>
        <Button type="submit" block loading={create.isPending}>Create user</Button>
      </form>
    </Sheet>
  )
}

export default function UsersPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const users = useUsers(true)
  const [q, setQ] = useState('')
  const [role, setRole] = useState('all')
  const [adding, setAdding] = useState(false)
  const [select, setSelect] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const list = useMemo(() => (users.data ?? []).filter((u) => (role === 'all' || s(u.role) === role) && (!q.trim() || [u.name, u.email, u.phone].some((v) => s(v).toLowerCase().includes(q.trim().toLowerCase())))), [users.data, q, role])
  const bulk = useMutation({
    mutationFn: (action: string) => bulkUsers(bid, picked, action),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: usersKey(bid) }); setPicked([]); setSelect(false); toast.success('Updated') },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const doBulk = async (action: string) => {
    if (action === 'delete' && !(await confirm({ title: 'Delete users?', message: 'Users will be deactivated. Audit history is kept.', confirmLabel: 'Delete', danger: true }))) return
    bulk.mutate(action)
  }
  return (
    <div data-testid="users-page" className="mx-auto max-w-4xl">
      <PageHeader title={select ? `${picked.length} selected` : 'Users'} back={<BackBtn to="/settings" />} actions={select
        ? <Button small variant="ghost" className="px-3" onClick={() => { setSelect(false); setPicked([]) }}>Exit selection</Button>
        : <Button small variant="ghost" className="px-3" aria-label="Select users" onClick={() => { setSelect(true); setPicked([]) }}>Select</Button>} />
      <div className="mb-3 flex items-center gap-2">
        <SearchField label="Search users" value={q} onChange={setQ} placeholder="Name, email or phone" />
        <Button className="h-12 !min-h-12 shrink-0 px-3 tablet:px-4" icon={<Plus className="size-5" />} onClick={() => setAdding(true)}><span className="max-tablet:sr-only">Add user</span></Button>
      </div>
      <p className="mb-3 text-[15px] leading-6 text-body">Tap a person to change the role, block, delete, give a new password or see what they did. <Link to="/home/activity" className="font-semibold text-link">Everyone’s activity</Link></p>
      <div className="mb-3 flex flex-wrap gap-2">{['all', 'owner', 'admin', 'manager', 'staff'].map((r) => <Chip key={r} selected={role === r} onClick={() => setRole(r)}>{r === 'all' ? 'All roles' : r[0]!.toUpperCase() + r.slice(1)}</Chip>)}</div>
      {select && picked.length > 0 && <div className="mb-3 flex flex-wrap gap-2">{(['activate', 'deactivate', 'block', 'delete'] as const).map((a) => <Button key={a} small variant={a === 'delete' ? 'danger' : 'secondary'} loading={bulk.isPending} onClick={() => void doBulk(a)}>{a[0]!.toUpperCase() + a.slice(1)}</Button>)}</div>}
      {users.isLoading ? <SkeletonList rows={6} /> : users.isError ? <ErrorState message="Could not load users" onRetry={() => void users.refetch()} />
        : list.length === 0 ? <EmptyState title={(users.data ?? []).length ? 'No users match filters' : 'No users yet'} message={(users.data ?? []).length ? 'Clear search or role filters to see more users.' : 'Add a warehouse user to get started.'} />
        : <ListCard data-testid="users-list">{list.map((u) => {
          const id = s(u.id); const nm = s(u.name) || s(u.email); const st = userStatus(u); const cls = 'flex min-h-16 items-center gap-3 px-4 py-2.5 hover:bg-surface2 active:bg-surface2'
          const row = (
            <>
              {select && <input type="checkbox" className="size-5" aria-label={`Select ${s(u.name)}`} checked={picked.includes(id)} onChange={() => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))} />}
              <span className="grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold text-white" style={{ background: avatarColor(nm) }}>{initials(nm)}</span>
              <RowText title={nm} sub={s(u.email)} />
              <span className="shrink-0 text-sm font-medium text-body capitalize">{s(u.role)}</span>
              {st !== 'Active' && <StatusBadge tone="error">{st}</StatusBadge>}
              {!select && <ChevronRight className="size-4 shrink-0 text-muted" />}
            </>)
          return <li key={id} data-testid="user-row">{select ? <label className={cls}>{row}</label> : <Link to={`/settings/users/${id}`} className={cls}>{row}</Link>}</li>
        })}</ListCard>}
      <AddUser open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}
