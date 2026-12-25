/** Which alerts ring this person's phone. The choice is kept on the server, so it holds on every phone. Everything stays in the list. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { toast } from '@/ui'
import { Group, SwitchRow } from './parts'

interface Choices { kinds: { key: string; label: string; on: boolean }[]; speak: boolean; can_speak: boolean }

export function AlertChoices({ bid }: { bid: string }) {
  const qc = useQueryClient()
  const key = ['alert-choices', bid]
  const q = useQuery({ queryKey: key, enabled: !!bid, queryFn: ({ signal }) => api<Choices>(bizPath(bid, '/notifications/choices'), { signal }) })
  const put = useMutation({
    mutationFn: (c: Choices) => api<Choices>(bizPath(bid, '/notifications/choices'), { method: 'PUT', body: { off: c.kinds.filter((k) => !k.on).map((k) => k.key), speak: c.speak } }),
    onMutate: (c) => { const was = q.data; qc.setQueryData(key, c); return was },
    onSuccess: (d) => { qc.setQueryData(key, d); void qc.invalidateQueries({ queryKey: ['agent-alerts', bid] }) },
    onError: (e, _c, was) => { qc.setQueryData(key, was); toast.error(friendlyApiError(e)) },
  })
  const d = q.data
  if (!d) return null
  return (
    <Group title="Which alerts ring your phone">
      {d.kinds.map((k) => <SwitchRow key={k.key} title={k.label} data-testid={`alert-${k.key}`} checked={k.on} disabled={put.isPending} onChange={() => put.mutate({ ...d, kinds: d.kinds.map((x) => (x.key === k.key ? { ...x, on: !x.on } : x)) })} />)}
      {d.can_speak && <SwitchRow title="Speak urgent alerts" sub="When the app is open. Not while you talk or type" data-testid="alert-speak" checked={d.speak} disabled={put.isPending} onChange={() => put.mutate({ ...d, speak: !d.speak })} />}
      <p className="px-4 py-3 text-[15px] text-muted">From 9 pm to 7 am the phone stays quiet. What waited comes at 7.</p>
    </Group>
  )
}
