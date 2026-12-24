/** /settings/ai-usage: minutes of voice left, and for the owner and admin who used what, the estimated cost and the limits. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { api, bizPath } from '@/api/client'
import { useSession } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { AiSetup } from './AiSetup'
import { UsageDays, type DayUse } from './UsageDays'
import { rupees } from '@/features/learning/learning'
import { Button, Card, ErrorState, PageHeader, SkeletonList, Input, toast } from '@/ui'

interface Use { today: number; month: number }
interface Usage {
  limits: { minutes_per_day: number; rupees_per_month: number }
  me: Use
  people?: (Use & { id: string; name: string; role: string; rupees_today: number; rupees_month: number })[]
  days?: DayUse[]
  questions?: Use
  rupees?: Use & { talk: number; month_end: number }
  can_edit: boolean
}
const mins = (n: number) => `${Math.round(n)} min`

function Bar({ value, of, label }: { value: number; of: number; label: string }) {
  const p = of > 0 ? Math.min(100, (value / of) * 100) : 100
  return <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={of} aria-valuenow={Math.min(value, of)} className="h-2.5 overflow-hidden rounded-full bg-surface2"><div className={`h-full rounded-full ${p >= 100 ? 'bg-error' : p >= 80 ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${p}%` }} /></div>
}

export default function AiUsagePage() {
  const bid = useSession((s) => s.business?.id ?? '')
  const isOwner = useSession((s) => s.business?.role === 'owner')
  const q = useQuery({ queryKey: ['ai-usage', bid], enabled: !!bid, queryFn: ({ signal }) => api<Usage>(bizPath(bid, '/ai-usage'), { signal }) })
  const u = q.data
  return (
    <div data-testid="ai-usage-page" className="mx-auto grid max-w-3xl gap-4 pb-10">
      <PageHeader title={isOwner ? 'AI usage and keys' : 'AI usage'} back={<BackBtn to="/settings" />} />
      {isOwner && <AiSetup bid={bid} />}
      {q.isError ? <ErrorState message={friendlyApiError(q.error)} onRetry={() => void q.refetch()} /> : !u ? <SkeletonList rows={4} /> : (
        <>
          <Card className="grid gap-2 p-4" data-testid="ai-mine">
            <p className="text-[15px] font-semibold text-body">My live talk today</p>
            <p className="text-2xl font-bold text-text">{mins(u.me.today)} <span className="text-base font-medium text-body">of {u.limits.minutes_per_day} min</span></p>
            <Bar value={u.me.today} of={u.limits.minutes_per_day} label="Minutes used today" />
            <p className="text-[15px] text-body">{mins(u.me.month)} this month. Typing, tips, guide and learning are not limited.</p>
          </Card>
          {u.rupees && (
            <Card className="grid gap-2 p-4" data-testid="ai-cost">
              <p className="text-[15px] font-semibold text-body">Cost this month (estimate)</p>
              <p className="text-2xl font-bold text-text">{rupees(Math.round(u.rupees.month))} <span className="text-base font-medium text-body">of {rupees(u.limits.rupees_per_month)}</span></p>
              <Bar value={u.rupees.month} of={u.limits.rupees_per_month} label="Rupees used this month" />
              <dl className="grid grid-cols-3 gap-2 pt-1 text-[15px]">
                {([['Today', rupees(Math.round(u.rupees.today))], ['Month end', `about ${rupees(u.rupees.month_end)}`], ['Questions', String(u.questions?.month ?? 0)]] as const).map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-semibold text-text">{v}</dd></div>)}
              </dl>
              <p className="text-[15px] text-body">You get a warning at 80%. At the limit only live talk stops until next month. Google’s bill is the real figure.</p>
            </Card>
          )}
          {u.days && <UsageDays days={u.days} people={u.people ?? []} />}
          {u.people && (
            <Card className="p-0" data-testid="ai-people">
              <table className="w-full text-left text-[15px]">
                <caption className="px-4 pt-3 pb-1 text-left font-semibold text-body">This month by person</caption>
                <thead><tr className="border-b border-border text-muted"><th scope="col" className="px-4 py-2 font-medium">Name</th><th scope="col" className="px-2 py-2 text-right font-medium">Talk</th><th scope="col" className="px-4 py-2 text-right font-medium">Cost</th></tr></thead>
                <tbody>{u.people.map((p) => <tr key={p.id} className="border-b border-border last:border-0"><th scope="row" className="px-4 py-2.5 font-semibold break-words text-text">{p.name} <span className="font-normal text-muted">{p.role}</span></th><td className="px-2 py-2.5 text-right whitespace-nowrap">{mins(p.month)}</td><td className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">{rupees(Math.round(p.rupees_month))}</td></tr>)}</tbody>
              </table>
            </Card>
          )}
          {u.can_edit && <Limits key={`${u.limits.minutes_per_day}-${u.limits.rupees_per_month}`} bid={bid} now={u.limits} />}
        </>
      )}
    </div>
  )
}

function Limits({ bid, now }: { bid: string; now: Usage['limits'] }) {
  const qc = useQueryClient()
  const [min, setMin] = useState(String(now.minutes_per_day))
  const [rs, setRs] = useState(String(now.rupees_per_month))
  const ok = (v: string, max: number) => /^\d+$/.test(v.trim()) && Number(v) <= max
  const minOk = ok(min, 240), rsOk = ok(rs, 200000)
  const save = useMutation({
    mutationFn: () => api(bizPath(bid, '/ai-usage/limits'), { method: 'PUT', body: { minutes_per_day: Number(min), rupees_per_month: Number(rs) } }),
    onSuccess: () => { toast.success('Limits saved'); void qc.invalidateQueries({ queryKey: ['ai-usage'] }) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  return (
    <form className="grid gap-3 rounded-2xl border border-border bg-card p-4" data-testid="ai-limits" onSubmit={(e) => { e.preventDefault(); if (minOk && rsOk) save.mutate() }}>
      <h2 className="text-[17px] font-bold">Limits</h2>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Minutes a day" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} error={minOk ? undefined : '0 to 240'} />
        <Input label="₹ a month, all" inputMode="numeric" value={rs} onChange={(e) => setRs(e.target.value)} error={rsOk ? undefined : '0 to 2,00,000'} />
      </div>
      <Button type="submit" loading={save.isPending} disabled={!minOk || !rsOk || (min === String(now.minutes_per_day) && rs === String(now.rupees_per_month))} className="justify-self-start">Save limits</Button>
    </form>
  )
}
