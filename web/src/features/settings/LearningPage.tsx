/** /settings/learning: what the app learned from the bills, how often it was right, learned words, and names typed twice. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { useSession } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { UnitCheck } from './UnitCheck'
import { X } from '@/ui/icons'
import { Card, ErrorState, PageHeader, SkeletonList, confirm, toast } from '@/ui'

interface Learned {
  known: number; learning: number; need: number
  score: Partial<Record<'supplier' | 'price' | 'qty' | 'when', { right: number; of: number }>>
  twins: { kind: 'supplier' | 'broker'; people: { id: string; name: string }[] }[]
  words: { id: string; word: string; item: string; on: boolean }[]
  can_edit: boolean
}
const WHAT = { supplier: 'Supplier', price: 'Price range', qty: 'Quantity', when: 'Next buying day' } as const

export default function LearningPage() {
  const bid = useSession((s) => s.business?.id ?? '')
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['stock', bid, 'learned'], enabled: !!bid, queryFn: ({ signal }) => api<Learned>(bizPath(bid, '/learning'), { signal }) })
  const remove = useMutation({
    mutationFn: (id: string) => api(bizPath(bid, `/learning/words/${id}`), { method: 'DELETE' }),
    onSuccess: () => { toast.success('Word removed'); void qc.invalidateQueries({ queryKey: ['stock', bid, 'learned'] }) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const d = q.data
  const asked = useQuery({ queryKey: ['stock', bid, 'unanswered'], enabled: !!bid && !!d?.can_edit, queryFn: ({ signal }) => api<{ id: string; q: string; at: string; times: number }[]>(bizPath(bid, '/learning/unanswered'), { signal }) })
  const drop = useMutation({
    mutationFn: (id?: string) => api(bizPath(bid, '/learning/unanswered'), { method: 'DELETE', query: { id } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['stock', bid, 'unanswered'] }),
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  const scores = d ? (Object.keys(WHAT) as (keyof typeof WHAT)[]).flatMap((k) => (d.score[k] ? [[WHAT[k], d.score[k]] as const] : [])) : []
  return (
    <div data-testid="learning-page" className="mx-auto grid max-w-3xl gap-4 pb-10">
      <PageHeader title="What the app learned" back={<BackBtn to="/settings" />} />
      {q.isError ? <ErrorState message={friendlyApiError(q.error)} onRetry={() => void q.refetch()} /> : !d ? <SkeletonList rows={5} /> : (
        <>
          {d.can_edit && <UnitCheck bid={bid} />}
          <Card className="grid gap-3 p-4" data-testid="learning-score">
            <p className="text-lg leading-6 font-bold text-text">{d.known ? `Knows ${d.known} ${d.known === 1 ? 'item' : 'items'} well` : 'Still learning'}</p>
            <p className="text-[15px] leading-6 text-body">{d.learning} {d.learning === 1 ? 'item needs' : 'items need'} more bills. After {d.need} bills of an item the app starts to guess. Until then it shows only the facts.</p>
            {scores.length > 0 && (
              <dl className="grid gap-3 border-t border-border pt-3">
                {scores.map(([name, s]) => (
                  <div key={name} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
                    <dt className="font-semibold">{name}</dt><dd className="text-body">right {s.right} of {s.of} times</dd>
                    <div aria-hidden className="col-span-2 h-2 overflow-hidden rounded-full bg-surface2"><div className="h-full rounded-full bg-primary" style={{ width: `${s.of ? (s.right / s.of) * 100 : 0}%` }} /></div>
                  </div>
                ))}
              </dl>
            )}
            <p className="text-[15px] leading-6 text-body">The app tests itself on your old bills: it guesses each one from the bills before it, then checks.</p>
          </Card>
          {d.twins.length > 0 && (
            <Card className="grid gap-2 p-4" data-testid="learning-twins">
              <h2 className="text-[17px] font-bold">Same name twice?</h2>
              <p className="text-[15px] leading-6 text-body">If these are one person, use only one of them. The app does not join them by itself.</p>
              <ul className="grid gap-2">{d.twins.map((t) => <li key={t.people.map((p) => p.id).join()} className="grid divide-y divide-border rounded-xl border border-border px-3">{t.people.map((p) => (d.can_edit ? <Link key={p.id} to={`/${t.kind}/${p.id}`} className="flex min-h-11 items-center font-semibold text-link">{p.name}</Link> : <span key={p.id} className="flex min-h-11 items-center font-semibold">{p.name}</span>))}</li>)}</ul>
            </Card>
          )}
          {!!asked.data?.length && (
            <Card className="grid gap-2 p-4" data-testid="learning-unanswered">
              <div className="flex items-center gap-3">
                <h2 className="min-w-0 flex-1 text-[17px] font-bold">Questions I could not answer</h2>
                <button type="button" disabled={drop.isPending} className="min-h-11 shrink-0 px-2 font-semibold text-error" onClick={async () => { if (await confirm({ title: 'Clear this list?', message: 'The questions are removed. Nothing else changes.', confirmLabel: 'Clear', danger: true })) drop.mutate(undefined) }}>Clear all</button>
              </div>
              <p className="text-[15px] leading-6 text-body">The data for these is not saved in Harisree. Who asked is never kept.</p>
              <ul className="max-h-96 divide-y divide-border overflow-y-auto">{asked.data.map((x) => (
                <li key={x.id} className="flex min-h-12 items-center gap-2 py-1">
                  <span className="min-w-0 flex-1"><b className="block font-semibold break-words">{x.q}</b><span className="block text-[13px] text-muted">{new Date(x.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}{x.times > 1 ? ` · asked ${x.times} times` : ''}</span></span>
                  <button type="button" disabled={drop.isPending} aria-label={`Remove ${x.q}`} onClick={() => drop.mutate(x.id)} className="grid size-11 shrink-0 place-items-center rounded-full text-muted"><X className="size-4" aria-hidden /></button>
                </li>))}</ul>
            </Card>
          )}
          <Card className="grid gap-2 p-4" data-testid="learning-words">
            <h2 className="text-[17px] font-bold">Your words</h2>
            <p className="text-[15px] leading-6 text-body">When the app does not know a word, pick the right item, supplier or broker on the form or in Search. After two times the word works for everyone, also by voice.</p>
            {d.words.length > 0 && (
              <ul className="divide-y divide-border">{d.words.map((w) => (
                <li key={w.id} data-testid="learned-word" className="flex min-h-14 items-center gap-3 py-1.5">
                  <span className="min-w-0 flex-1"><b className="block font-semibold break-words">{w.word}</b><span className="block text-[15px] break-words text-body">{w.item}{w.on ? '' : ' · once so far'}</span></span>
                  {d.can_edit && <button type="button" disabled={remove.isPending} aria-label={`Remove the word ${w.word}`} className="min-h-11 shrink-0 px-2 font-semibold text-error"
                    onClick={async () => { if (await confirm({ title: `Remove “${w.word}”?`, message: `Searching it will not find ${w.item} any more.`, confirmLabel: 'Remove', danger: true })) remove.mutate(w.id) }}>Remove</button>}
                </li>))}</ul>
            )}
          </Card>
        </>
      )}
    </div>
  )
}
