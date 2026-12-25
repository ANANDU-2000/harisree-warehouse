/** The forms of a photographed or pasted bill, one after the other: new items first, then a purchase for each supplier. Each has its own Save.
 *  `save` is given when the bill waits in the list of what ChatGPT or Claude prepared: it is then saved through that request. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { api, bizPath } from '@/api/client'
import { ItemCard, type SavedItems } from '@/features/assistant/ItemCard'
import type { SavedItem } from '@/features/assistant/itemDraft'
import { withSaved, type PhotoStep } from '@/features/assistant/photo'
import { PurchaseCard } from '@/features/assistant/PurchaseCard'
import type { Card } from '@/features/assistant/purchaseDraft'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { toast } from '@/ui'
import { Check } from '@/ui/icons'

type SaveStep = <T>(body: { step: PhotoStep['kind']; draft: object; allow_duplicate?: boolean }) => Promise<T>

export function BillSteps({ bid, first, save, onEnd, end }: { bid: string; first: PhotoStep[]; save?: SaveStep; /** after the last form; how many were saved */ onEnd?: (saved: number) => void; end: (saved: number) => ReactNode }) {
  const qc = useQueryClient()
  const [steps, setSteps] = useState(first)
  const [at, setAt] = useState(0)
  const [saved, setSaved] = useState<string[]>([])
  // A purchase that waited is checked again: items may have been added since the bill was read.
  const next = useMutation({
    mutationFn: async ({ items }: { items?: SavedItem[]; count: number }) => {
      const all = withSaved(steps, items)
      const s = all[at + 1]
      if (s?.kind === 'purchase') all[at + 1] = { ...s, card: await api<Card>(bizPath(bid, '/agent/purchase-card'), { method: 'POST', body: s.draft }) }
      return [...all]
    },
    onSuccess: (all) => { setSteps(all); window.scrollTo({ top: 0 }) },
    onError: (e) => toast.error(friendlyApiError(e)),
    onSettled: (_all, _e, v) => { setAt((n) => n + 1); if (at + 1 >= steps.length) onEnd?.(v.count) },
  })
  const done = (note: string, items?: SavedItem[]) => {
    setSaved((x) => [...x, note])
    void qc.invalidateQueries({ predicate: (x) => x.queryKey[0] !== 'waiting-open' })
    next.mutate({ items, count: saved.length + 1 })
  }
  const skip = () => next.mutate({ count: saved.length })
  const step = steps[at]
  return (
    <>
      {saved.length > 0 && <ul className="grid gap-1" data-testid="scan-saved">{saved.map((t, i) => <li key={i} className="flex items-start gap-2 text-[15px] font-semibold text-success"><Check className="mt-0.5 size-5 shrink-0" aria-hidden />{t}</li>)}</ul>}
      {!step ? <section className="grid justify-items-center gap-4 rounded-2xl border border-border bg-card px-4 py-6 text-center" data-testid="scan-done"><p className="text-lg font-bold text-text">{saved.length ? 'All done' : 'Nothing was saved'}</p>{end(saved.length)}</section>
        : next.isPending ? <p role="status" className="py-6 text-center text-lg font-semibold text-text">Opening the next one…</p> : (
          <>
            {steps.length > 1 && <p className="px-1 text-[15px] font-semibold text-body" data-testid="scan-step">{at + 1} of {steps.length}: {step.kind === 'items' ? 'new items first' : 'purchase'}</p>}
            {step.kind === 'items'
              ? <ItemCard key={step.card.request_id} bid={bid} initial={step.card} cancel="Skip" onSaved={(t, _undo, items) => done(t, items)} onDismiss={skip} save={save && ((draft) => save<SavedItems>({ step: 'items', draft: { ...draft, request_id: step.card.request_id } }))} />
              : <PurchaseCard key={step.card.request_id} bid={bid} initial={step.card} cancel="Skip" onSaved={done} onDismiss={skip} save={save && (async (draft, allow_duplicate) => (await save<{ say: { en: string } }>({ step: 'purchase', draft: { ...draft, request_id: step.card.request_id }, allow_duplicate })).say.en)} />}
          </>
        )}
    </>
  )
}
