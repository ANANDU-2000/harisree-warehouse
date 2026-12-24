/** Search results: the answer and the call button are on the result itself, so a forgotten supplier is one tap away. */
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { CallButton } from '@/features/learning/CallButton'
import { rupees, shortDate, telOf, unitWord, type Buy, type Person } from '@/features/learning/learning'
import { formatQty } from '@/ui'
import { ChevronRight, Phone } from '@/ui/icons'

export interface FoundItem { id: string; name: string; item_code?: string; category_name?: string; type_name?: string; default_unit?: string; in_hand?: number; last?: Buy; sellers?: Person[] }
export interface FoundPerson extends Person { items?: { id: string; name: string; bills: number; qty: number; unit: string; booked: string; newest: boolean; buy?: number | null }[] }
export interface FoundType { id: string; name: string; category_id?: string; category_name?: string; sellers?: Person[] }

const CARD = 'grid grid-cols-[minmax(0,1fr)] gap-2 rounded-2xl border border-border bg-card p-3.5'
const Head = ({ to, name, sub, onOpen }: { to: string; name: string; sub?: ReactNode; onOpen?: () => void }) => (
  <Link to={to} onClick={onOpen} className="flex min-h-11 items-center gap-2">
    <span className="min-w-0 flex-1"><b className="block text-base leading-5 font-bold break-words text-text">{name}</b>{sub && <span className="block pt-0.5 text-sm leading-5 text-muted">{sub}</span>}</span>
    <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
  </Link>
)
const lastWords = (b: { qty: number; unit: string; booked: string; buy?: number | null }) => `Last ${formatQty(b.qty)} ${unitWord(b.qty, b.unit)}, ${shortDate(b.booked)}${b.buy ? `, ${rupees(b.buy)} a ${b.unit}` : ''}`
const page = (role: 'Supplier' | 'Broker', p: Person, canEdit: boolean) => (canEdit ? `/${role.toLowerCase()}/${p.id}` : undefined)

export function ItemResult({ m, canEdit, onOpen }: { m: FoundItem; canEdit: boolean; onOpen: () => void }) {
  const broker = m.last?.broker
  const who = m.sellers?.length ? m.sellers : m.last?.supplier ? [m.last.supplier] : []
  const under = [m.in_hand != null ? `${formatQty(m.in_hand)} ${unitWord(m.in_hand, m.default_unit ?? '')} in hand` : '', m.item_code].filter(Boolean).join(' · ')
  return (
    <div data-testid="search-item" className={CARD}>
      <Head to={`/catalog/item/${m.id}`} onOpen={onOpen} name={m.name || 'Item'} sub={<>{under && <span className="block">{under}</span>}{m.last && <span className="block font-medium text-text">{lastWords(m.last)}</span>}</>} />
      {(who.length > 0 || broker) && <div className="grid gap-2 tablet:grid-cols-3">
        {who.map((p) => <CallButton key={p.id} wide role="Supplier" person={p} addTo={page('Supplier', p, canEdit)} />)}
        {broker && <CallButton wide role="Broker" person={broker} addTo={page('Broker', broker, canEdit)} />}
      </div>}
    </div>
  )
}

export function PersonResult({ role, p, canEdit, open }: { role: 'Supplier' | 'Broker'; p: FoundPerson; canEdit: boolean; open: boolean }) {
  const newest = p.items?.find((x) => x.newest)
  const top = (p.items ?? []).slice(0, 3).map((x) => x.name).join(', ')
  const sub = <>{newest && <span className="block font-medium text-text">{newest.name}: {lastWords(newest).replace(/^Last /, '')}</span>}{top && <span className="block">Usually: {top}</span>}{!p.items?.length && 'No purchases yet'}</>
  const words = <><b className="block text-base leading-5 font-bold break-words text-text">{p.name}</b><span className="block pt-0.5 text-sm leading-5 text-muted">{sub}</span></>
  return (
    <div data-testid={`search-${role.toLowerCase()}`} className="flex items-center gap-3 rounded-2xl border border-border bg-card p-3.5">
      {open ? <Link to={`/${role.toLowerCase()}/${p.id}`} className="min-w-0 flex-1">{words}</Link> : <div className="min-w-0 flex-1">{words}</div>}
      {p.phone
        ? <a href={telOf(p.phone)} data-testid="call" aria-label={`Call ${role.toLowerCase()} ${p.name}`} className="grid size-13 shrink-0 place-items-center rounded-full bg-primary-soft text-primary active:bg-primary-soft2"><Phone className="size-6" aria-hidden /></a>
        : canEdit && <Link to={page(role, p, true)!} aria-label={`Add a phone number for ${p.name}`} className="grid min-h-11 shrink-0 place-items-center text-sm font-semibold text-link">Add number</Link>}
    </div>
  )
}

export function TypeResult({ t, canEdit }: { t: FoundType; canEdit: boolean }) {
  return (
    <div data-testid="search-type" className={CARD}>
      <Head to={t.category_id ? `/catalog/category/${t.category_id}/type/${t.id}` : '#'} name={t.name} sub={t.category_name ? `In ${t.category_name}` : undefined} />
      {!!t.sellers?.length && <div className="grid gap-2 tablet:grid-cols-3">{t.sellers.map((p) => <CallButton key={p.id} wide role="Supplier" person={p} addTo={page('Supplier', p, canEdit)} />)}</div>}
    </div>
  )
}
