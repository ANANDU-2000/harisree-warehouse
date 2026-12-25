/** One tap sends the PDF of a bill on WhatsApp: to the supplier with prices, to staff without. Below: who got the order by itself, when the
 *  owner has set that up in Settings, Connections. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { api, bizPath } from '@/api/client'
import type { BusinessBrief } from '@/api/types'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, toast } from '@/ui'
import type { TradePurchase } from './domain/tradePurchase'

type Status = 'waiting' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed' | 'stopped'
interface Person { id: string; name: string; status: Status; say: string | null; at: string }
interface Orders { on: boolean; ready: boolean; people: Person[]; tell: 'changed' | 'cancelled' | null }
const SAY: Record<Status, string> = { waiting: 'Goes out in a minute', sending: 'Going out now', sent: 'Sent', delivered: 'Delivered', read: 'Seen', failed: 'Not sent', stopped: 'Not sent' }

export function WhatsAppCard({ bid, p, business, prices, lead }: { bid: string; p: TradePurchase; business: BusinessBrief | null; prices: boolean; lead: boolean }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState<'supplier' | 'staff' | null>(null)
  const at = ['whatsapp-orders', bid, p.id], path = bizPath(bid, `/whatsapp/orders/${p.id}`)
  const q = useQuery({
    queryKey: at, enabled: lead && !!bid && !!p.id, retry: false, queryFn: ({ signal }) => api<Orders>(path, { signal }),
    refetchInterval: (x) => (x.state.data?.people.some((r) => r.status === 'waiting' || r.status === 'sending') ? 15_000 : false),
  })
  const act = useMutation({ mutationFn: (to: string) => api<Orders>(path + to, { method: 'POST' }), onSuccess: (d) => qc.setQueryData(at, d), onError: (e) => { toast.error(friendlyApiError(e)); void q.refetch() } })
  const send = async (who: 'supplier' | 'staff') => {
    setBusy(who)
    try {
      const r = await (await import('./pdf/purchasePdf')).sendOnWhatsApp(bid, p, business, who)
      if (r.message) (r.ok ? toast.success : toast.info)(r.message)
    } catch { toast.error('Could not make the PDF. Try again.') } finally { setBusy(null) }
  }
  // "Share this bill" in the Assistant opens the bill here.
  const box = useRef<HTMLElement>(null), asked = useLocation().hash === '#share'
  useEffect(() => { if (asked) box.current?.scrollIntoView({ block: 'center' }) }, [asked])
  const people = q.data?.people ?? []
  if (!p.lines.length) return null
  return (
    <section ref={box} className={clsx('rounded-2xl border bg-card p-4', asked ? 'border-primary ring-2 ring-primary' : 'border-border')} data-testid="whatsapp-card" aria-label="WhatsApp">
      <h3 className="font-bold">Send the PDF on WhatsApp</h3>
      <div className="mt-3 flex flex-wrap gap-2">
        {prices && <Button loading={busy === 'supplier'} disabled={!!busy} onClick={() => void send('supplier')} data-testid="whatsapp-supplier">To the supplier</Button>}
        <Button variant={prices ? 'secondary' : undefined} loading={busy === 'staff'} disabled={!!busy} onClick={() => void send('staff')} data-testid="whatsapp-staff">{prices ? 'To staff, no prices' : 'Send'}</Button>
      </div>
      {people.length > 0 && (
        <ul className="mt-3 divide-y divide-border border-t border-border" data-testid="whatsapp-people">
          {people.map((x) => (
            <li key={x.id} className="flex min-h-14 flex-wrap items-center gap-x-3 py-2">
              <span className="min-w-0 flex-1"><b className="block break-words">{x.name}</b>
                <span className={clsx('block text-[15px]', x.status === 'failed' ? 'text-error' : x.status === 'delivered' || x.status === 'read' ? 'text-success' : 'text-muted')}>{SAY[x.status]}{x.say && x.status !== 'waiting' ? `. ${x.say}` : ''}</span></span>
              {x.status === 'failed' && <Button small variant="secondary" disabled={act.isPending} onClick={() => act.mutate(`/again/${x.id}`)}>Send again</Button>}
            </li>
          ))}
        </ul>
      )}
      {q.data?.tell && (
        <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-border pt-3" data-testid="whatsapp-tell">
          <p className="min-w-0 flex-1 font-semibold">{q.data.tell === 'cancelled' ? 'They do not know yet that it is cancelled.' : 'This bill changed after they got it.'}</p>
          <Button loading={act.isPending} onClick={() => act.mutate('/tell')}>Tell them</Button>
        </div>
      )}
    </section>
  )
}
