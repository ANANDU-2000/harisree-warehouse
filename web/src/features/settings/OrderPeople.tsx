/** Who gets every new order on WhatsApp by itself. A person is asked first: WhatsApp allows messages only to people who agreed. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { confirm, toast } from '@/ui'
import { SwitchRow } from './parts'

export interface OrderPerson { id: string; name: string; role: string; phone: string | null; number_ok: boolean; on: boolean }
const key = (bid: string) => ['whatsapp-people', bid]

export function OrderPeople({ bid, only }: { bid: string; only?: string }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: key(bid), enabled: !!bid, retry: false, queryFn: ({ signal }) => api<OrderPerson[]>(bizPath(bid, '/whatsapp/people'), { signal }) })
  const put = useMutation({
    mutationFn: (x: { id: string; on: boolean }) => api<OrderPerson[]>(bizPath(bid, `/whatsapp/people/${x.id}`), { method: 'PUT', body: { on: x.on, agreed: x.on } }),
    onSuccess: (d) => { qc.setQueryData(key(bid), d); void qc.invalidateQueries({ queryKey: ['connections', bid] }) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const flip = async (x: OrderPerson) => {
    if (!x.on && !(await confirm({ title: `Did ${x.name} agree?`, message: `Every new order goes to ${x.phone ?? 'this number'} on WhatsApp, without prices. WhatsApp allows this only for people who said yes.`, confirmLabel: 'Yes, agreed' }))) return
    put.mutate({ id: x.id, on: !x.on })
  }
  const rows = (q.data ?? []).filter((x) => !only || x.id === only)
  return <>{rows.map((x) => (
    <SwitchRow key={x.id} data-testid="order-person" title={only ? 'Send new orders on WhatsApp' : x.name} checked={x.on} disabled={put.isPending || (!x.on && !x.number_ok)} onChange={() => void flip(x)}
      sub={x.number_ok ? (only ? 'The order PDF without prices, one minute after it is saved' : x.phone ?? '') : 'No mobile number that works on WhatsApp'} />
  ))}</>
}
