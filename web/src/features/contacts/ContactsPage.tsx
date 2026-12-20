/** Port of contacts_page.dart (People hub: Suppliers / Brokers; Catalog hub links to /catalog). */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MoreVertical, Phone, Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useBusinessId, useSession } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, Chip, EmptyState, ErrorState, Input, PageHeader, SkeletonList, confirm, toast } from '@/ui'
import { EditSheet } from './ContactForms'
import { avatarColor, brokerCommissionLabel, contactKeys, contactMatches, deleteBroker, deleteSupplier, initials, useBrokers, useSuppliers, type Obj } from './contactsApi'

const s = (v: unknown) => (v == null ? '' : String(v))

function RowMenu({ kind, c, onEdit, onDelete }: { kind: 'supplier' | 'broker'; c: Obj; onEdit: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false)
  const nav = useNavigate()
  const go = (fn: () => void) => () => { setOpen(false); fn() }
  return (
    <div className="relative">
      <button aria-label={`Actions for ${s(c.name)}`} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o) }} className="grid size-11 place-items-center"><MoreVertical className="size-5" /></button>
      {open && (
        <div className="absolute right-0 z-20 w-40 rounded-lg border border-border bg-card py-1 shadow-lg" role="menu">
          <button role="menuitem" className="block min-h-11 w-full px-3 text-left" onClick={go(() => nav(`/${kind}/${s(c.id)}`))}>View detail</button>
          <button role="menuitem" className="block min-h-11 w-full px-3 text-left" onClick={go(onEdit)}>Edit</button>
          <button role="menuitem" className="block min-h-11 w-full px-3 text-left text-error" onClick={go(onDelete)}>Delete</button>
        </div>
      )}
    </div>
  )
}

export default function ContactsPage() {
  const bid = useBusinessId()
  const role = useSession((x) => x.business?.role)
  const qc = useQueryClient()
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const tab = sp.get('tab') === 'brokers' ? 'brokers' : 'suppliers'
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<{ kind: 'supplier' | 'broker'; item: Obj } | null>(null)
  const sup = useSuppliers()
  const bro = useBrokers()
  const active = tab === 'suppliers' ? sup : bro
  const matches = useMemo(() => (active.data ?? []).filter((c) => contactMatches(c, q.trim())), [active.data, q])
  // Draw 40 rows at a time: 1,500 suppliers in one list is a 130,000px page that freezes phones.
  const [shown, setShown] = useState(40)
  useEffect(() => { setShown(40) }, [q, tab])
  const list = useMemo(() => matches.slice(0, shown), [matches, shown])

  const del = useMutation({
    mutationFn: ({ kind, id }: { kind: 'supplier' | 'broker'; id: string }) => (kind === 'supplier' ? deleteSupplier(bid, id) : deleteBroker(bid, id)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: contactKeys.all(bid) }); void qc.invalidateQueries({ queryKey: ['purchases'] }); toast.success('Deleted') },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const remove = async (kind: 'supplier' | 'broker', c: Obj) => {
    if (role !== 'owner') { toast.error('Only the workspace owner can delete.'); return }
    const ok = await confirm({ title: kind === 'supplier' ? 'Delete supplier?' : 'Delete broker?', message: kind === 'supplier' ? 'This cannot be undone. No purchase entries must reference this supplier.' : 'Removes broker only if no entries or suppliers reference them.', confirmLabel: 'Delete', danger: true })
    if (ok) del.mutate({ kind, id: s(c.id) })
  }

  return (
    <div data-testid="contacts-page" className="pb-24">
      <PageHeader title="Contacts" actions={<Button icon={<Plus className="size-4" />} onClick={() => nav(tab === 'suppliers' ? '/contacts/supplier/new' : '/brokers/quick-create')}>{tab === 'suppliers' ? 'Add supplier' : 'Add broker'}</Button>} />
      <div className="mb-3 flex flex-wrap gap-2">
        <Chip selected={tab === 'suppliers'} onClick={() => setSp({})}>Suppliers{sup.data ? ` (${sup.data.length})` : ''}</Chip>
        <Chip selected={tab === 'brokers'} onClick={() => setSp({ tab: 'brokers' })}>Brokers{bro.data ? ` (${bro.data.length})` : ''}</Chip>
        <Chip onClick={() => nav('/catalog')}>Catalog</Chip>
      </div>
      <div className="mb-3"><Input label="Search contacts" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, phone or place" /></div>
      {active.isLoading ? <SkeletonList rows={6} />
        : active.isError ? <ErrorState message="Could not load contacts." onRetry={() => void active.refetch()} />
        : list.length === 0 ? (q.trim()
          ? <EmptyState title={tab === 'suppliers' ? 'No supplier matches' : 'No broker matches'} message="Try another name, or clear search." />
          : <EmptyState title={tab === 'suppliers' ? 'No suppliers yet' : 'No brokers yet'} message={tab === 'suppliers' ? 'Add a supplier to start purchases and rates.' : 'Add a broker to link commissions on purchases.'} />)
        : (
          <ul className="space-y-2" data-testid="contacts-list">
            {list.map((c) => {
              const nm = s(c.name) || '—'
              const kind = tab === 'suppliers' ? 'supplier' : 'broker'
              return (
                <li key={s(c.id)} data-testid="contact-row">
                  <Card className="flex items-center gap-3 p-2.5">
                    <Link to={`/${kind}/${s(c.id)}`} className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold text-white" style={{ background: avatarColor(nm) }}>{initials(nm)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 block font-semibold">{nm}</span>
                        {s(c.location) && <span className="line-clamp-1 block text-sm text-body">{s(c.location)}</span>}
                        {kind === 'broker' && brokerCommissionLabel(c) && <span className="block text-body">Commission {brokerCommissionLabel(c)}</span>}
                      </span>
                    </Link>
                    {s(c.phone) && <a href={`tel:${s(c.phone).replace(/\s/g, '')}`} aria-label={`Call ${nm}`} className="grid size-11 place-items-center text-primary"><Phone className="size-5" /></a>}
                    <RowMenu kind={kind} c={c} onEdit={() => setEditing({ kind, item: c })} onDelete={() => void remove(kind, c)} />
                  </Card>
                </li>
              )
            })}
          </ul>
        )}
      {matches.length > list.length && (
        <div className="flex flex-col items-center gap-1 py-4" data-testid="contacts-more">
          <Button variant="secondary" onClick={() => setShown((n) => n + 40)}>{`Show ${Math.min(40, matches.length - list.length)} more`}</Button>
          <span className="text-sm text-muted">{`Showing ${list.length} of ${matches.length}. Use search to find one quickly.`}</span>
        </div>
      )}
      {editing && <EditSheet open kind={editing.kind} item={editing.item} onClose={() => setEditing(null)} />}
    </div>
  )
}
