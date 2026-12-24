/** /purchase/scan-draft: photos of a notebook or bill, up to 4 pages. New items are checked first, then one purchase for each supplier.
 *  Nothing is saved until Save on each form, and the photos are not kept. Staff get only the new items. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { ItemCard } from '@/features/assistant/ItemCard'
import type { SavedItem } from '@/features/assistant/itemDraft'
import { MAX_PAGES, readPhotos, withSaved, type PhotoStep } from '@/features/assistant/photo'
import { PurchaseCard } from '@/features/assistant/PurchaseCard'
import type { Card } from '@/features/assistant/purchaseDraft'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, PageHeader, toast } from '@/ui'
import { Camera, Check, ImagePlus, X } from '@/ui/icons'

interface Page { url: string; file: File }

export default function ScanDraftPage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const qc = useQueryClient()
  const cam = useRef<HTMLInputElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const [pages, setPages] = useState<Page[]>([])
  const [steps, setSteps] = useState<PhotoStep[]>([])
  const [at, setAt] = useState(0)
  const [saved, setSaved] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const urls = useRef<string[]>([])
  useEffect(() => { const u = urls.current; return () => u.forEach((x) => URL.revokeObjectURL(x)) }, [])

  const add = (list: FileList | null) => {
    const files = [...(list ?? [])]
    if (!files.length) return
    if (pages.length + files.length > MAX_PAGES) toast.info(`${MAX_PAGES} photos at a time.`)
    setMessage('')
    setPages((p) => [...p, ...files.map((file) => { const url = URL.createObjectURL(file); urls.current.push(url); return { url, file } })].slice(0, MAX_PAGES))
  }
  const read = useMutation({
    mutationFn: () => readPhotos(bid, pages.map((p) => p.file)),
    onSuccess: (r) => { setSteps(r.steps); setAt(0); setSaved([]); setMessage(r.message ?? '') },
    onError: (e) => setMessage(friendlyApiError(e)),
  })
  // A purchase that waited is checked again: items may have been added since the photo was read.
  const next = useMutation({
    mutationFn: async (items: SavedItem[] | undefined) => {
      const all = withSaved(steps, items)
      const s = all[at + 1]
      if (s?.kind === 'purchase') all[at + 1] = { ...s, card: await api<Card>(bizPath(bid, '/agent/purchase-card'), { method: 'POST', body: s.draft }) }
      return [...all]
    },
    onSuccess: (all) => { setSteps(all); setAt((n) => n + 1); window.scrollTo({ top: 0 }) },
    onError: (e) => { toast.error(friendlyApiError(e)); setAt((n) => n + 1) },
  })
  const done = (note: string, items?: SavedItem[]) => { setSaved((x) => [...x, note]); void qc.invalidateQueries(); next.mutate(items) }
  const again = () => { setPages([]); setSteps([]); setSaved([]); setMessage(''); read.reset() }
  const step = steps[at]
  const count = `${pages.length} page${pages.length === 1 ? '' : 's'}`

  return (
    <div data-testid="scan-draft-page" className="mx-auto grid max-w-2xl gap-4 pb-28">
      <PageHeader title="Photo of notebook or bill" />
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} data-testid="scan-camera" />
      <input ref={pick} type="file" accept="image/*" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} data-testid="scan-file" />

      {steps.length === 0 ? (
        <>
          {pages.length === 0 ? (
            <section className="grid justify-items-center gap-3 rounded-2xl border border-border bg-card px-4 py-6 text-center">
              <span className="grid size-16 place-items-center rounded-full bg-primary-soft text-primary"><Camera className="size-8" aria-hidden /></span>
              <p className="text-lg font-bold text-text">Take a photo of the page</p>
              <p className="max-w-sm text-[15px] leading-6 text-body">English or Malayalam. Up to {MAX_PAGES} pages. Lay it flat in good light. You check everything before it is saved.</p>
            </section>
          ) : (
            <ul className="grid grid-cols-2 gap-3 tablet:grid-cols-4" aria-label="Pages">
              {pages.map((p, i) => (
                <li key={p.url} className="relative">
                  <img src={p.url} alt={`Page ${i + 1}`} className="aspect-[3/4] w-full rounded-xl border border-border bg-surface2 object-cover" />
                  {!read.isPending && <button type="button" aria-label={`Remove page ${i + 1}`} onClick={() => setPages((x) => x.filter((y) => y !== p))} className="absolute top-1.5 right-1.5 grid size-11 place-items-center rounded-full bg-white text-text shadow"><X className="size-5" aria-hidden /></button>}
                </li>
              ))}
            </ul>
          )}
          {message && <p role="alert" data-testid="scan-message" className="rounded-xl bg-surface2 px-4 py-3 text-base font-semibold text-text">{message}</p>}
          {read.isPending ? (
            <p role="status" data-testid="scan-reading" className="py-3 text-center text-lg font-semibold text-text">Reading {count}…</p>
          ) : (
            <div className="grid gap-3">
              {pages.length > 0 && <Button block onClick={() => { setMessage(''); read.mutate() }} data-testid="scan-read">Read {count}</Button>}
              {pages.length < MAX_PAGES && (
                <div className="grid grid-cols-2 gap-3">
                  <Button variant={pages.length ? 'secondary' : 'primary'} onClick={() => cam.current?.click()} data-testid="scan-take" icon={<Camera className="size-5" />} className="px-2 whitespace-nowrap">{pages.length ? 'Next page' : 'Camera'}</Button>
                  <Button variant="secondary" onClick={() => pick.current?.click()} icon={<ImagePlus className="size-5" />} className="px-2 whitespace-nowrap">Gallery</Button>
                </div>
              )}
              <p className="text-center text-sm text-muted">The photo goes to Google to be read. It is not kept.</p>
            </div>
          )}
        </>
      ) : (
        <>
          {saved.length > 0 && <ul className="grid gap-1" data-testid="scan-saved">{saved.map((t, i) => <li key={i} className="flex items-start gap-2 text-[15px] font-semibold text-success"><Check className="mt-0.5 size-5 shrink-0" aria-hidden />{t}</li>)}</ul>}
          {!step ? (
            <section className="grid justify-items-center gap-4 rounded-2xl border border-border bg-card px-4 py-6 text-center" data-testid="scan-done">
              <p className="text-lg font-bold text-text">{saved.length ? 'All done' : 'Nothing was saved'}</p>
              <div className="flex flex-wrap justify-center gap-3"><Button variant="secondary" onClick={again}>Another photo</Button><Button onClick={() => nav('/home')}>Home</Button></div>
            </section>
          ) : next.isPending ? <p role="status" className="py-6 text-center text-lg font-semibold text-text">Opening the next one…</p> : (
            <>
              {steps.length > 1 && <p className="px-1 text-[15px] font-semibold text-body" data-testid="scan-step">{at + 1} of {steps.length}: {step.kind === 'items' ? 'new items first' : 'purchase'}</p>}
              {step.kind === 'items'
                ? <ItemCard key={step.card.request_id} bid={bid} initial={step.card} cancel="Skip" onSaved={(t, _undo, items) => done(t, items)} onDismiss={() => next.mutate(undefined)} />
                : <PurchaseCard key={step.card.request_id} bid={bid} initial={step.card} cancel="Skip" onSaved={(t) => done(t)} onDismiss={() => next.mutate(undefined)} />}
            </>
          )}
        </>
      )}
    </div>
  )
}
