/** The guide itself: lights the real button, dims the rest, says one short sentence. Works above every page and form, by touch, keyboard and screen reader. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useIsStaff, useSession } from '@/auth/session'
import { createVoicePlayer } from '@/features/assistant/voicePlayer'
import { Button } from '@/ui'
import { RotateCcw, Volume2, VolumeX, X } from '@/ui/icons'
import { guideSeen, markGuideSeen, useGuide } from './guide'
import { topicOf, tour, voiceFile, type Lang, type Step } from './steps'

interface Box { x: number; y: number; w: number; h: number }
const GAP = 12
const W = { en: { of: 'of', back: 'Back', next: 'Next', done: 'Done', skip: 'Skip', skipPage: 'Skip this page', whole: 'Show me the whole app', page: 'Next page' }, ml: { of: '/', back: 'പിന്നോട്ട്', next: 'അടുത്തത്', done: 'കഴിഞ്ഞു', skip: 'നിർത്തുക', skipPage: 'ഈ പേജ് വിടുക', whole: 'ആപ്പ് മുഴുവൻ കാണിക്കുക', page: 'അടുത്ത പേജ്' } }

function find(at: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(at)) {
    const r = el.getBoundingClientRect()
    if (r.width > 4 && r.height > 4 && r.right > 0 && r.left < window.innerWidth && getComputedStyle(el).visibility !== 'hidden') return el
  }
  return null
}

export function GuideHost() {
  const key = useGuide((s) => s.topic)
  return key ? <Guide key={key} topicKey={key} /> : null
}

function Guide({ topicKey }: { topicKey: string }) {
  const { whole, lang, sound, open, close, setLang, setSound } = useGuide()
  const staff = useIsStaff()
  const nav = useNavigate()
  const path = useLocation().pathname
  const topic = topicOf(topicKey)!
  const [steps, setSteps] = useState<Step[] | null>(null)
  const [i, setI] = useState(0)
  const [hole, setHole] = useState<Box | null>(null)
  const [cardH, setCardH] = useState(240)
  const dialog = useRef<HTMLDialogElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const [player] = useState(() => createVoicePlayer(() => undefined))
  const step = steps?.[i]

  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); return () => { player.stop(); d?.close() } }, [player])

  // Only parts that are really on this page are explained. A page that is still loading gets a moment (5 s at most).
  useEffect(() => {
    let t = 0
    let tries = 0
    let same = 0 // looks in a row that found the same parts
    let seen = -1
    const look = () => {
      const here = topic.steps.filter((s) => !s.at || find(s.at))
      same = here.length === seen ? same + 1 : 0
      seen = here.length
      const loading = !!document.querySelector('main [aria-busy=true], main .animate-pulse')
      const enough = here.length === topic.steps.length || (same >= 3 && !loading)
      if (!enough && ++tries < 25) { t = window.setTimeout(look, 200); return }
      setSteps(here.length ? here : topic.steps.slice(0, 1))
    }
    t = window.setTimeout(look, whole ? 150 : 0)
    return () => window.clearTimeout(t)
  }, [topic, whole, path])

  const measure = useCallback(() => {
    const el = step?.at ? find(step.at) : null
    if (!el) { setHole(null); return }
    const r = el.getBoundingClientRect(), pad = 6
    const top = Math.max(4, r.top - pad), bottom = Math.min(window.innerHeight - 4, r.bottom + pad)
    const next = { x: Math.max(4, r.left - pad), y: top, w: Math.min(window.innerWidth - 8, r.width + pad * 2), h: Math.max(24, bottom - top) }
    setHole((o) => (o && Math.abs(o.x - next.x) + Math.abs(o.y - next.y) + Math.abs(o.w - next.w) + Math.abs(o.h - next.h) < 1 ? o : next))
  }, [step])
  useLayoutEffect(() => {
    const el = step?.at ? find(step.at) : null
    if (el) {
      // Centred if the card fits below it; a tall part goes to the top, under the page's own title bar, so more of it stays lit.
      const tall = window.innerHeight / 2 - el.getBoundingClientRect().height / 2 < 300
      const was = el.style.scrollMarginTop
      if (tall) el.style.scrollMarginTop = '72px'
      el.scrollIntoView({ block: tall ? 'start' : 'center' })
      el.style.scrollMarginTop = was
    }
    measure()
    const t = window.setInterval(measure, 250) // the page may still load or move
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => { window.clearInterval(t); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true) }
  }, [step, measure])
  useLayoutEffect(() => { if (card.current) setCardH(card.current.offsetHeight) }, [step, lang, hole])

  const say = useCallback(async (s: Step, l: Lang) => {
    if ((await player.speak(s[l], { url: voiceFile(topic, s, l) })) === 'failed') void player.speak(s[l])
  }, [player, topic])
  useEffect(() => { if (step && sound) void say(step, lang); else player.stop() }, [step, lang, sound, say, player])

  const pages = tour(staff)
  const at = pages.findIndex((t) => t.key === topicKey)
  const nextPage = whole ? pages[at + 1] : undefined
  const goPage = (t: typeof pages[number] | undefined) => {
    if (!t) { close(); return }
    open(t.key, true)
    void nav((staff ? t.go!.staff : t.go!.owner)!)
  }
  const last = !!steps && i >= steps.length - 1
  const forward = () => { if (!steps) return; if (!last) setI(i + 1); else goPage(nextPage) }
  const back = () => setI((n) => Math.max(0, n - 1))

  // The card sits beside the lit part, wherever there is more room, and never over it.
  const vw = window.innerWidth, vh = window.innerHeight, cw = Math.min(400, vw - 24)
  let lit = hole, top = Math.max(12, (vh - cardH) / 2), left = (vw - cw) / 2
  if (hole) {
    const below = vh - (hole.y + hole.h), above = hole.y, under = below >= Math.min(above, cardH + GAP * 2)
    if (under) { const y = Math.min(hole.y + hole.h + GAP, vh - cardH - GAP); lit = { ...hole, h: Math.max(24, Math.min(hole.h, y - GAP - hole.y)) }; top = y } else top = Math.max(GAP, hole.y - cardH - GAP)
    if (!under && top + cardH > hole.y) lit = { ...hole, y: top + cardH + GAP, h: Math.max(24, hole.y + hole.h - top - cardH - GAP) }
    left = Math.min(Math.max(12, hole.x), vw - cw - 12)
  }
  const w = W[lang]
  const icon = 'grid size-11 shrink-0 place-items-center rounded-full text-body hover:bg-surface2'
  return (
    <dialog
      ref={dialog} aria-label={`Guide: ${topic.title.en}`} data-testid="guide" data-topic={topicKey} data-step={i + 1}
      onCancel={(e) => { e.preventDefault(); close() }}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') { e.preventDefault(); forward() } else if (e.key === 'ArrowLeft') { e.preventDefault(); back() } }}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-transparent p-0 text-text backdrop:bg-transparent"
    >
      {lit
        ? <div data-testid="guide-hole" aria-hidden className="pointer-events-none fixed rounded-2xl ring-4 ring-primary transition-all duration-300 motion-reduce:transition-none" style={{ left: lit.x, top: lit.y, width: lit.w, height: lit.h, boxShadow: '0 0 0 4px var(--color-primary), 0 0 0 200vmax rgb(0 0 0 / 0.62)' }} />
        : <div aria-hidden className="pointer-events-none fixed inset-0 bg-black/60" />}
      {step && steps && (
        <div ref={card} data-testid="guide-card" className="fixed grid gap-3 rounded-3xl bg-white p-4 shadow-2xl" style={{ top, left, width: cw }}>
          <div className="-mt-1 -mr-1 flex items-center gap-1">
            <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-muted"><span lang={lang}>{topic.title[lang]}</span> <span className="whitespace-nowrap" data-testid="guide-count">{i + 1} {w.of} {steps.length}</span></p>
            <button type="button" onClick={() => void say(step, lang)} aria-label="Play again" className={icon}><RotateCcw className="size-5" aria-hidden /></button>
            <button type="button" onClick={() => setSound(!sound)} aria-pressed={sound} aria-label={sound ? 'Turn the voice off' : 'Turn the voice on'} data-testid="guide-sound" className={icon}>{sound ? <Volume2 className="size-5" aria-hidden /> : <VolumeX className="size-5" aria-hidden />}</button>
            <button type="button" onClick={close} aria-label="Close guide" data-testid="guide-close" className={icon}><X className="size-5" aria-hidden /></button>
          </div>
          <p lang={lang} aria-live="polite" data-testid="guide-text" className="text-lg leading-7 font-medium text-text">{step[lang]}</p>
          <div role="group" aria-label="Language" className="flex gap-1 justify-self-start rounded-xl bg-surface2 p-1">
            {([['ml', 'മലയാളം'], ['en', 'English']] as [Lang, string][]).map(([l, name]) => <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => setLang(l)} className={`min-h-9 rounded-lg px-3 text-sm font-semibold ${lang === l ? 'bg-white text-primary shadow-sm' : 'text-body'}`}>{name}</button>)}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {i > 0 ? <Button variant="secondary" block onClick={back} className="min-h-12">{w.back}</Button> : <Button variant="secondary" block onClick={() => (whole ? goPage(nextPage) : close())} data-testid="guide-skip" className="min-h-12">{whole && nextPage ? w.skipPage : w.skip}</Button>}
            <Button block autoFocus onClick={forward} data-testid="guide-next" className="min-h-12">{!last ? w.next : nextPage ? w.page : w.done}</Button>
          </div>
          {last && !whole && at >= 0 && <button type="button" onClick={() => goPage(pages[0])} data-testid="guide-whole" className="min-h-11 text-[15px] font-semibold text-link">{w.whole}</button>}
        </div>
      )}
    </dialog>
  )
}

/** Asked once, on Home, the first time a person signs in on this device. Choosing the language starts the tour. */
export function GuideOffer() {
  const user = useSession((s) => s.profile?.id ?? '')
  const staff = useIsStaff()
  const { topic, open, setLang } = useGuide()
  const [gone, setGone] = useState(false)
  if (!user || gone || topic || guideSeen(user)) return null
  const answer = (l?: Lang) => { markGuideSeen(user); setGone(true); if (l) { setLang(l); open(tour(staff)[0]!.key, true) } }
  const pick = 'min-h-11 rounded-xl bg-primary px-4 text-[15px] font-semibold text-white'
  return (
    <section aria-label="Guide" data-testid="guide-offer" className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-primary-soft p-3">
      <p className="min-w-[12rem] flex-1 text-[15px] leading-5 font-semibold text-text">New here? Let the app show you around, with voice.</p>
      <span className="flex items-center gap-2"><button type="button" lang="ml" onClick={() => answer('ml')} className={pick}>മലയാളം</button><button type="button" onClick={() => answer('en')} className={pick}>English</button>
        <button type="button" onClick={() => answer()} className="min-h-11 px-2 text-[15px] font-semibold text-link">Not now</button></span>
    </section>
  )
}
