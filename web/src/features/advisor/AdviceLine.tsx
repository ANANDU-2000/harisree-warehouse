/** One quiet line of advice inside a form: a fact from the data, and at most one thing to do. It has its own place, so it never covers Save. */
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, bizPath } from '@/api/client'
import { word } from '@/features/assistant/words'
import { useGuide } from '@/features/guide/guide'
import { fromPage } from '@/features/purchase/wizard/fromCard'
import { useWizardDraft } from '@/features/purchase/wizard/store'
import { Info, X } from '@/ui/icons'
import { closedTips, closeTipKey, tipsOn, type Tip } from './tips'

export function AdviceLine({ tip }: { tip: Tip | null | undefined }) {
  const lang = useGuide((s) => s.lang)
  const [closed, setClosed] = useState(closedTips)
  if (!tip || !tipsOn() || closed.includes(tip.key)) return null
  return (
    <div role="status" lang={lang} data-testid="advice-line" className="flex items-center gap-2 rounded-xl bg-primary-soft py-1 pr-1 pl-3">
      <Info className="size-5 shrink-0 text-primary" aria-hidden />
      <p className="min-w-0 flex-1 py-1.5 text-[15px] leading-5 font-medium break-words text-text">{tip.text}</p>
      {tip.to && tip.label && <Link to={tip.to} className="inline-flex min-h-11 shrink-0 items-center px-1 text-[15px] font-semibold text-primary">{word(tip.label, lang)}</Link>}
      <button type="button" onClick={() => setClosed(closeTipKey(tip.key))} aria-label="Close tip" className="grid size-11 shrink-0 place-items-center rounded-full text-muted"><X className="size-4" aria-hidden /></button>
    </div>
  )
}

/** New purchase: the page's own form is looked at by the server a moment after the last change. */
export function PurchaseAdvice({ bid, off }: { bid: string; off: boolean }) {
  const lang = useGuide((s) => s.lang)
  const draft = useWizardDraft((s) => s.draft)
  const [seen, setSeen] = useState(draft)
  useEffect(() => { const t = window.setTimeout(() => setSeen(draft), 900); return () => window.clearTimeout(t) }, [draft])
  const body = { ...fromPage(seen, null), request_id: undefined }
  const q = useQuery({
    queryKey: ['wizard', bid, 'advice', lang, JSON.stringify([body.supplier_id, body.lines, body.purchase_date])], enabled: !off && !!bid && tipsOn() && seen.lines.length > 0, retry: false, staleTime: 60_000,
    queryFn: ({ signal }) => api<Tip | null>(bizPath(bid, '/agent/advice'), { method: 'POST', body: { draft: body, closed: closedTips(), lang }, signal }),
  })
  return seen === draft ? <AdviceLine tip={q.data} /> : null
}

/** Advice the page can see by itself, in the chosen language. */
export const useSay = () => { const lang = useGuide((s) => s.lang); return (en: string, ml: string) => (lang === 'ml' ? ml : en) }
