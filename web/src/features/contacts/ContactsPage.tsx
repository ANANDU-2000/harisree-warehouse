/** Port of contacts_page.dart (People hub: Suppliers / Brokers; Catalog hub links to /catalog). */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MoreVertical, Phone, Plus, Search, X } from '@/ui/icons'
import { clsx } from 'clsx'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useBusinessId, useSession } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, EmptyState, ErrorState, PageHeader, SkeletonList, confirm, toast } from '@/ui'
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
    <div data-testid="contacts-page" className="mx-auto max-w-4xl pb-24">
      <PageHeader title="Contacts" />
      <div role="tablist" aria-label="Contact type" className="mb-3 grid grid-cols-[1.45fr_1.1fr_1fr] gap-1 rounded-xl bg-surface2 p-1">
        {([['suppliers', `Suppliers${sup.data ? ` (${sup.data.length})` : ''}`], ['brokers', `Brokers${bro.data ? ` (${bro.data.length})` : ''}`], ['catalog', 'Catalog']] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={k === tab} onClick={() => (k === 'catalog' ? nav('/catalog') : k === 'brokers' ? setSp({ tab: 'brokers' }) : setSp({}))}
            className={clsx('min-h-10 truncate rounded-lg px-2 text-sm font-semibold active:opacity-80', k === tab ? 'bg-card text-text shadow-sm' : 'text-body')}>{label}</button>
        ))}
      </div>
      <div className="mb-3 flex items-center gap-2">
        <label className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-xl border-2 border-border bg-card px-3">
          <Search className="size-5 shrink-0 text-muted" />
          <input aria-label="Search contacts" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tab === 'suppliers' ? 'Search suppliers…' : 'Search brokers…'} className="min-w-0 flex-1 bg-transparent text-base text-text placeholder:text-muted outline-none" />
          {q && <button type="button" aria-label="Clear search" onClick={() => setQ('')} className="-mr-2 grid size-11 shrink-0 place-items-center"><X className="size-5 text-muted" /></button>}
        </label>
        <button type="button" aria-label={tab === 'suppliers' ? 'Add supplier' : 'Add broker'} onClick={() => nav(tab === 'suppliers' ? '/contacts/supplier/new' : '/brokers/quick-create')}
          className="inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 font-bold text-white active:opacity-90 tablet:px-4"><Plus className="size-5" /><span className="hidden tablet:inline">{tab === 'suppliers' ? 'Add supplier' : 'Add broker'}</span></button>
      </div>
      {active.isLoading ? <SkeletonList rows={6} />
        : active.isError ? <ErrorState message="Could not load contacts." onRetry={() => void active.refetch()} />
        : list.length === 0 ? (q.trim()
          ? <EmptyState title={tab === 'suppliers' ? 'No supplier matches' : 'No broker matches'} message="Try another name, or clear search." />
          : <EmptyState title={tab === 'suppliers' ? 'No suppliers yet' : 'No brokers yet'} message={tab === 'suppliers' ? 'Add a supplier to start purchases and rates.' : 'Add a broker to link commissions on purchases.'} />)
        : (
          <ul className="overflow-hidden rounded-2xl border border-border bg-card" data-testid="contacts-list">
            {list.map((c, i) => {
              const nm = s(c.name) || '—'
              const kind = tab === 'suppliers' ? 'supplier' : 'broker'
              const letter = /[A-Za-z]/.test(nm[0] ?? '') ? nm[0]!.toUpperCase() : '#'
              const prev = i > 0 ? s(list[i - 1]!.name) || '—' : ''
              const prevLetter = i > 0 ? (/[A-Za-z]/.test(prev[0] ?? '') ? prev[0]!.toUpperCase() : '#') : ''
              return (
                <Fragment key={s(c.id)}>
                  {letter !== prevLetter && <li aria-hidden className="bg-surface2 px-4 py-1 text-xs font-bold tracking-wide text-muted">{letter}</li>}
                  <li data-testid="contact-row" className={clsx('flex items-center gap-1 pr-1 pl-3', letter === prevLetter && 'border-t border-border/70')}>
                    <Link to={`/${kind}/${s(c.id)}`} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2 active:opacity-70">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full text-sm font-bold text-white" style={{ background: avatarColor(nm) }}>{initials(nm)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold text-text">{nm}</span>
                        {s(c.location) && <span className="block truncate text-sm text-muted">{s(c.location)}</span>}
                        {kind === 'broker' && brokerCommissionLabel(c) && <span className="block truncate text-sm text-muted">Commission {brokerCommissionLabel(c)}</span>}
                      </span>
                    </Link>
                    {s(c.phone) && <a href={`tel:${s(c.phone).replace(/\s/g, '')}`} aria-label={`Call ${nm}`} className="grid size-11 place-items-center rounded-full text-primary active:bg-primary-soft"><Phone className="size-5" /></a>}
                    <RowMenu kind={kind} c={c} onEdit={() => setEditing({ kind, item: c })} onDelete={() => void remove(kind, c)} />
                  </li>
                </Fragment>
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
