/** /purchase/scan-draft: photos of a notebook or bill (up to 4 pages), a PDF, or the text of a bill from any AI tool or message.
 *  New items are checked first, then one purchase for each supplier. Nothing is saved until Save on each form, and the photos are not kept.
 *  Other apps can send here with Share → Harisree (?shared=1). Staff get only the new items. */
import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useBusinessId } from '@/auth/session'
import { MAX_PAGES, isPdf, readPhotos, readText, type PhotoStep } from '@/features/assistant/photo'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { takeShared } from '@/lib/shared'
import { Button, PageHeader, toast } from '@/ui'
import { Camera, ClipboardList, FileText, ImagePlus, X } from '@/ui/icons'
import { BillSteps } from './BillSteps'

interface Page { url: string; file: File }

export default function ScanDraftPage() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const cam = useRef<HTMLInputElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const [pages, setPages] = useState<Page[]>([])
  const [text, setText] = useState<string | null>(null) // null = photos, not text
  const [steps, setSteps] = useState<PhotoStep[]>([])
  const [message, setMessage] = useState('')
  const urls = useRef<string[]>([])
  useEffect(() => { const u = urls.current; return () => u.forEach((x) => URL.revokeObjectURL(x)) }, [])

  const add = (list: ArrayLike<File> | null) => {
    const files = Array.from(list ?? [])
    if (!files.length) return
    if (pages.length + files.length > MAX_PAGES) toast.info(`${MAX_PAGES} photos at a time.`)
    setMessage('')
    setPages((p) => [...p, ...files.map((file) => { const url = URL.createObjectURL(file); urls.current.push(url); return { url, file } })].slice(0, MAX_PAGES))
  }
  const took = useRef(false)
  useEffect(() => {
    if (!sp.has('shared') || took.current) return
    took.current = true
    void takeShared().then((got) => {
      if (got.files.length) add(got.files)
      else if (got.text.trim()) setText(got.text)
      else setMessage('Nothing arrived from the other app. Try Share again, or paste the text here.')
      setSp({}, { replace: true })
    })
  })
  const read = useMutation({
    mutationFn: () => (text === null ? readPhotos(bid, pages.map((p) => p.file)) : readText(bid, text)),
    onSuccess: (r) => { setSteps(r.steps); setMessage(r.message ?? '') },
    onError: (e) => setMessage(friendlyApiError(e)),
  })
  const paste = async () => {
    setMessage('')
    setText('')
    try { const t = await navigator.clipboard.readText(); if (t.trim()) setText((now) => now || t) } catch { /* not allowed: the person pastes by hand */ }
  }
  const again = () => { setPages([]); setText(null); setSteps([]); setMessage(''); read.reset() }
  const count = `${pages.length} page${pages.length === 1 ? '' : 's'}`

  return (
    <div data-testid="scan-draft-page" className="mx-auto grid max-w-2xl gap-4 pb-28">
      <PageHeader title="Photo of notebook or bill" />
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} data-testid="scan-camera" />
      <input ref={pick} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} data-testid="scan-file" />

      {steps.length === 0 ? (
        <>
          {text !== null ? (
            <label className="grid gap-2 rounded-2xl border border-border bg-card p-4">
              <span className="text-[17px] font-bold text-text">Text of the bill</span>
              <span className="text-[15px] leading-6 text-body">From ChatGPT, Gemini, Claude or a message. Hold inside the box and press Paste.</span>
              <textarea data-testid="scan-text" value={text} maxLength={20000} disabled={read.isPending} onChange={(e) => setText(e.target.value)} rows={9} placeholder={'Supplier: …\nSugar 50 kg, 20 bags, 2100'} className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-base leading-6 text-text" />
            </label>
          ) : pages.length === 0 ? (
            <section className="grid justify-items-center gap-3 rounded-2xl border border-border bg-card px-4 py-6 text-center">
              <span className="grid size-16 place-items-center rounded-full bg-primary-soft text-primary"><Camera className="size-8" aria-hidden /></span>
              <p className="text-lg font-bold text-text">Take a photo of the page</p>
              <p className="max-w-sm text-[15px] leading-6 text-body">English or Malayalam. Up to {MAX_PAGES} pages, or a PDF. Lay it flat in good light. You check everything before it is saved.</p>
            </section>
          ) : (
            <ul className="grid grid-cols-2 gap-3 tablet:grid-cols-4" aria-label="Pages">
              {pages.map((p, i) => (
                <li key={p.url} className="relative">
                  {isPdf(p.file) ? <div role="img" aria-label={`Page ${i + 1}`} className="grid aspect-[3/4] w-full place-items-center rounded-xl border border-border bg-surface2 text-center text-[17px] font-bold text-body"><span><FileText className="mx-auto mb-1 size-10 text-primary" aria-hidden />PDF</span></div>
                    : <img src={p.url} alt={`Page ${i + 1}`} className="aspect-[3/4] w-full rounded-xl border border-border bg-surface2 object-cover" />}
                  {!read.isPending && <button type="button" aria-label={`Remove page ${i + 1}`} onClick={() => setPages((x) => x.filter((y) => y !== p))} className="absolute top-1.5 right-1.5 grid size-11 place-items-center rounded-full bg-white text-text shadow"><X className="size-5" aria-hidden /></button>}
                </li>
              ))}
            </ul>
          )}
          {message && <p role="alert" data-testid="scan-message" className="rounded-xl bg-surface2 px-4 py-3 text-base font-semibold text-text">{message}</p>}
          {read.isPending ? (
            <p role="status" data-testid="scan-reading" className="py-3 text-center text-lg font-semibold text-text">Reading {text === null ? count : 'the text'}…</p>
          ) : (
            <div className="grid gap-3">
              {text !== null && <><Button block disabled={!text.trim()} onClick={() => { setMessage(''); read.mutate() }} data-testid="scan-read">Read this text</Button><Button block variant="secondary" onClick={again}>Use a photo</Button></>}
              {text === null && pages.length > 0 && <Button block onClick={() => { setMessage(''); read.mutate() }} data-testid="scan-read">Read {count}</Button>}
              {text === null && pages.length < MAX_PAGES && (
                <div className="grid grid-cols-2 gap-3">
                  <Button variant={pages.length ? 'secondary' : 'primary'} onClick={() => cam.current?.click()} data-testid="scan-take" icon={<Camera className="size-5" />} className="px-2 whitespace-nowrap">{pages.length ? 'Next page' : 'Camera'}</Button>
                  <Button variant="secondary" onClick={() => pick.current?.click()} icon={<ImagePlus className="size-5" />} className="px-2 whitespace-nowrap">Gallery</Button>
                </div>
              )}
              {text === null && pages.length === 0 && <Button block variant="secondary" onClick={() => void paste()} data-testid="scan-paste" icon={<ClipboardList className="size-5" />}>Paste text</Button>}
              <p className="text-center text-sm text-muted">{text === null ? 'The photo' : 'The text'} goes to Google to be read. It is not kept.</p>
            </div>
          )}
        </>
      ) : (
        <BillSteps bid={bid} first={steps} end={() => <div className="flex flex-wrap justify-center gap-3"><Button variant="secondary" onClick={again}>Another bill</Button><Button onClick={() => nav('/home')}>Home</Button></div>} />
      )}
    </div>
  )
}
