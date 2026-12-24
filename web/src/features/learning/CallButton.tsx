/** One supplier or broker, one tap to ring them. The phone's own dialler opens; the person presses call there. */
import { clsx } from 'clsx'
import { Link } from 'react-router'
import { Phone } from '@/ui/icons'
import { telOf } from './learning'

export function CallButton({ role, person, addTo, wide }: { role: 'Supplier' | 'Broker'; person: { id: string; name: string; phone: string | null }; addTo?: string; wide?: boolean }) {
  const box = clsx('inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-xl border border-border bg-white px-3 text-left', wide && 'w-full')
  const words = (
    <span className="min-w-0 flex-1">
      <span className="block text-xs leading-4 text-muted">{role}</span>
      <span className="block truncate text-[15px] leading-5 font-semibold text-text">{person.name}</span>
    </span>
  )
  if (person.phone) return <a href={telOf(person.phone)} aria-label={`Call ${role.toLowerCase()} ${person.name}`} data-testid="call" className={clsx(box, 'active:bg-primary-soft')}>{words}<Phone className="size-5 shrink-0 text-primary" aria-hidden /></a>
  return <span className={box} data-testid="no-phone">{words}{addTo && <Link to={addTo} aria-label={`Add a phone number for ${person.name}`} className="grid min-h-11 shrink-0 place-items-center text-sm font-semibold text-link">Add number</Link>}</span>
}
