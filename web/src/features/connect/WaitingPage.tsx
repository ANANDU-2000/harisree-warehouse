/** /waiting: what Claude or ChatGPT prepared. Each opens as the filled form: check, change, then Save or Reject. Nothing is saved without that tap. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ApiError, api, bizPath } from '@/api/client'
import { useBusinessId, useSession } from '@/auth/session'
import { ChangeCard, type ChangeCardData, type Saved } from '@/features/assistant/ChangeCard'
import { ItemCard, type SavedItems } from '@/features/assistant/ItemCard'
import type { ItemCardData } from '@/features/assistant/itemDraft'
import { PurchaseCard, type Card as PurchaseForm } from '@/features/assistant/PurchaseCard'
import type { PhotoStep } from '@/features/assistant/photo'
import { BackBtn } from '@/features/contacts/BackBtn'
import { BillSteps } from '@/features/purchase/BillSteps'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, EmptyState, ErrorState, ListCard, PageHeader, RowText, SkeletonList, confirm, formatDateTime, toast } from '@/ui'
import { ChevronRight } from '@/ui/icons'
import { useWaiting, type Waiting } from './waiting'

interface Opened extends Waiting { card: unknown; problem: string }
interface Before { about: string; source: string; at: string }
const isGone = (e: unknown) => e instanceof ApiError && e.status === 410

/** A change without a form of its own (a stock count): the words, then Save. */
function PlainCard({ initial, save, onSaved, onDismiss }: { initial: { text: string }; save: (text: string) => Promise<Saved>; onSaved: (note: string) => void; onDismiss: () => void }) {
  const [text, setText] = useState(initial.text)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const once = useRef(false)
  const go = async () => {
    if (once.current) return
    once.current = true
    setBusy(true)
    setError('')
    try { onSaved((await save(text)).say.en) } catch (e) {
      const d = e instanceof ApiError && e.detail && typeof e.detail === 'object' ? (e.detail as { card?: { text: string } }) : null
      if (d?.card) setText(d.card.text)
      setError(friendlyApiError(e))
      once.current = false
      setBusy(false)
    }
  }
  return (
    <div data-testid="plain-card" className="grid gap-3 rounded-2xl border border-border bg-card p-4">
      <p className="text-[17px] leading-7 font-semibold text-text">{text}</p>
      {error && <p role="alert" className="text-sm font-semibold text-error">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-border pt-3">
        <Button variant="secondary" className="min-h-12 px-4" disabled={busy} onClick={onDismiss}>Reject</Button>
        <Button className="min-h-12 px-6" disabled={busy} onClick={() => void go()} data-testid="plain-card-save">{busy ? 'Saving…' : 'Save'}</Button>
      </div>
    </div>
  )
}

export default function WaitingPage() {
  const bid = useBusinessId()
  const owner = useSession((s) => (s.business?.role ?? '').toLowerCase() === 'owner' || !!s.profile?.is_super_admin)
  const [sp, setSp] = useSearchParams()
  const id = sp.get('open')
  const list = useWaiting()
  const rows = list.data ?? []
  const back = () => setSp({}, { replace: true })

  if (!owner) return <div className="mx-auto max-w-3xl"><PageHeader title="Waiting for you" back={<BackBtn to="/home" />} /><EmptyState title="Only the owner sees this" message="Changes prepared by Claude or ChatGPT wait for the owner." /></div>
  if (id) return <OpenOne key={id} bid={bid} id={id} back={back} />
  return (
    <div data-testid="waiting-page" className="mx-auto max-w-3xl pb-10">
      <PageHeader title="Waiting for you" back={<BackBtn to="/home" />} />
      {list.isLoading ? <SkeletonList rows={3} /> : list.isError ? <ErrorState message="Could not load the list" onRetry={() => void list.refetch()} />
        : rows.length === 0 ? <EmptyState art="bell" title="Nothing is waiting" message="When Claude or ChatGPT prepares a purchase or a change, it comes here. Only your Save makes it real." />
        : (
          <ListCard data-testid="waiting-list">
            {rows.map((r) => (
              <li key={r.id}>
                <button type="button" data-testid="waiting-row" onClick={() => setSp({ open: r.id })} className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left">
                  <RowText wrap title={`${r.title}: ${r.about}`} sub={`${r.source}, ${formatDateTime(r.created_at)}`} />
                  <ChevronRight className="size-5 shrink-0 text-muted" />
                </button>
              </li>
            ))}
          </ListCard>
        )}
      <SavedBefore bid={bid} />
    </div>
  )
}

function SavedBefore({ bid }: { bid: string }) {
  const rows = useQuery({ queryKey: ['waiting', bid, 'saved'], enabled: !!bid, queryFn: ({ signal }) => api<Before[]>(bizPath(bid, '/agent/pending/saved'), { signal }) }).data ?? []
  if (!rows.length) return null
  return (
    <section className="mt-5">
      <h2 className="mb-1.5 text-[15px] font-bold text-text">Saved by you</h2>
      <ListCard data-testid="waiting-saved">{rows.map((r, i) => <li key={i} className="flex min-h-14 items-center px-4 py-2.5"><RowText wrap title={r.about} sub={formatDateTime(r.at)} /></li>)}</ListCard>
    </section>
  )
}

function OpenOne({ bid, id, back }: { bid: string; id: string; back: () => void }) {
  const qc = useQueryClient()
  const [done, setDone] = useState<{ note: string; to?: string | null } | null>(null)
  // Opened once: a refetch must not write over what is being changed by hand.
  const q = useQuery({ queryKey: ['waiting-open', bid, id], staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, retry: (n, e) => !isGone(e) && n < 2, queryFn: ({ signal }) => api<Opened>(bizPath(bid, `/agent/pending/${id}`), { signal }) })
  const r = q.data
  const post = <T,>(body: object) => api<T>(bizPath(bid, `/agent/pending/${id}/save`), { method: 'POST', body })
  const saved = (note: string, to?: string | null) => { setDone({ note, to }); void qc.invalidateQueries({ predicate: (x) => x.queryKey[0] !== 'waiting-open' }) }
  const reject = async () => {
    if (!(await confirm({ title: 'Reject this?', message: 'It is removed from the list. Nothing is saved.', confirmLabel: 'Reject', danger: true }))) return
    try {
      await api(bizPath(bid, `/agent/pending/${id}`), { method: 'DELETE' })
      toast.success('Rejected. Nothing was saved.')
      void qc.invalidateQueries({ queryKey: ['waiting', bid] })
      back()
    } catch (e) { toast.error(friendlyApiError(e)) }
  }
  const no = () => void reject()
  const [ended, setEnded] = useState(false)
  // The last form of a bill is done: it leaves the list.
  const finish = (n: number) => { setEnded(true); if (n) void api(bizPath(bid, `/agent/pending/${id}`), { method: 'DELETE' }).catch(() => null).then(() => qc.invalidateQueries({ queryKey: ['waiting', bid] })) }
  return (
    <div data-testid="waiting-open" className="mx-auto max-w-2xl pb-10">
      <PageHeader title={r?.title ?? 'Waiting for you'} back={<BackBtn to="/waiting" />} />
      {done ? (
        <div className="grid justify-items-start gap-3 rounded-2xl border border-border bg-card p-4" data-testid="waiting-done">
          <p className="text-[17px] font-semibold text-success">{done.note}</p>
          <div className="flex flex-wrap gap-2">
            {done.to && <Link to={done.to} className="inline-flex min-h-12 items-center rounded-xl bg-primary px-5 font-bold text-white">Open it</Link>}
            <Button variant="secondary" className="min-h-12 px-5" onClick={back}>Back to the list</Button>
          </div>
        </div>
      ) : q.isLoading ? <SkeletonList rows={5} />
        : isGone(q.error) ? <EmptyState title="This is done" message="It was already saved or rejected, or it is older than a day." action={<Button onClick={back}>Back to the list</Button>} />
        : !r ? <ErrorState message="Could not open this" onRetry={() => void q.refetch()} />
        : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
            <p className="text-[15px] text-muted">{r.source} prepared this, {formatDateTime(r.created_at)}. {r.kind === 'change' && (r.card as ChangeCardData | null)?.action.startsWith('delete_') ? 'Nothing is deleted until you tap Delete.' : 'Nothing is saved until you tap Save.'}</p>
            {!r.card ? (
              <div className="grid justify-items-start gap-3 rounded-2xl border border-border bg-card p-4"><p className="text-[17px] font-semibold text-text">{r.problem}</p><Button variant="secondary" onClick={no}>Reject</Button></div>
            ) : r.kind === 'bill' ? <><BillSteps bid={bid} first={(r.card as { steps: PhotoStep[] }).steps} save={post} onEnd={finish} end={(n) => <div className="flex flex-wrap justify-center gap-3">{!n && <Button variant="secondary" onClick={no}>Remove this bill</Button>}<Button onClick={back}>Back to the list</Button></div>} /><button type="button" onClick={no} className="min-h-12 justify-self-center px-4 text-[15px] font-semibold text-error" data-testid="bill-reject" hidden={ended}>Reject the whole bill</button></>
              : r.kind === 'purchase' ? <PurchaseCard bid={bid} initial={r.card as PurchaseForm} cancel="Reject" onSaved={() => {}} onDismiss={no} save={async (draft, allow_duplicate) => { const o = await post<Saved>({ draft, allow_duplicate }); saved(o.say.en, o.to); return o.say.en }} />
              : r.kind === 'item' ? <ItemCard bid={bid} initial={r.card as ItemCardData} cancel="Reject" onSaved={(note, _undo, items) => saved(note, items?.length === 1 ? `/catalog/item/${items[0]!.id}` : null)} onDismiss={no} save={(draft) => post<SavedItems>({ draft })} />
              : r.kind === 'change' ? <ChangeCard bid={bid} initial={r.card as ChangeCardData} cancel="Reject" onSaved={saved} onDismiss={no} save={(draft) => post<Saved>({ draft })} />
              : <PlainCard initial={r.card as { text: string }} onSaved={saved} onDismiss={no} save={(text) => post<Saved>({ text })} />}
          </div>
        )}
    </div>
  )
}
