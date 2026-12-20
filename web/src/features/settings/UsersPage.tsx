/** Port of user_management_page.dart: list, filter, add, bulk actions. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useBusinessId } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, Chip, EmptyState, ErrorState, Input, PageHeader, Select, Sheet, SkeletonList, Textarea, confirm, toast } from '@/ui'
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
    <Sheet open={open} onClose={onClose} title="Add user">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); const v = validateUserForm(f); setErrs(v); if (!Object.keys(v).length) create.mutate() }}>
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
    <div data-testid="users-page">
      <PageHeader title={select ? `${picked.length} selected` : 'Users'} back={<BackBtn to="/settings" />} actions={<>
        <Button small variant="secondary" onClick={() => { setSelect((x) => !x); setPicked([]) }}>{select ? 'Exit selection' : 'Select users'}</Button>
        <Button small icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add user</Button>
      </>} />
      <div className="mb-2 flex flex-wrap gap-2">{['all', 'owner', 'admin', 'manager', 'staff'].map((r) => <Chip key={r} selected={role === r} onClick={() => setRole(r)}>{r === 'all' ? 'All roles' : r[0]!.toUpperCase() + r.slice(1)}</Chip>)}</div>
      <div className="mb-3"><Input label="Search users" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or phone" /></div>
      {select && picked.length > 0 && <div className="mb-3 flex flex-wrap gap-2">{(['activate', 'deactivate', 'block', 'delete'] as const).map((a) => <Button key={a} small variant={a === 'delete' ? 'danger' : 'secondary'} loading={bulk.isPending} onClick={() => void doBulk(a)}>{a[0]!.toUpperCase() + a.slice(1)}</Button>)}</div>}
      {users.isLoading ? <SkeletonList rows={6} /> : users.isError ? <ErrorState message="Could not load users" onRetry={() => void users.refetch()} />
        : list.length === 0 ? <EmptyState title={(users.data ?? []).length ? 'No users match filters' : 'No users yet'} message={(users.data ?? []).length ? 'Clear search or role filters to see more users.' : 'Add a warehouse user to get started.'} />
        : <ul className="space-y-2" data-testid="users-list">{list.map((u) => {
          const id = s(u.id)
          const row = (
            <Card className="flex items-center gap-3 p-3.5">
              {select && <input type="checkbox" className="size-5" aria-label={`Select ${s(u.name)}`} checked={picked.includes(id)} onChange={() => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))} />}
              <span className="min-w-0 flex-1"><span className="block font-extrabold">{s(u.name) || s(u.email)}</span><span className="block break-all text-body">{s(u.email)}</span></span>
              <span className="text-right text-sm"><span className="block font-semibold capitalize">{s(u.role)}</span><span className={`block ${userStatus(u) === 'Active' ? 'text-success' : 'text-error'}`}>{userStatus(u)}</span></span>
            </Card>)
          return <li key={id} data-testid="user-row">{select ? <div>{row}</div> : <Link to={`/settings/users/${id}`}>{row}</Link>}</li>
        })}</ul>}
      <AddUser open={adding} onClose={() => setAdding(false)} />
    </div>
  )
}
