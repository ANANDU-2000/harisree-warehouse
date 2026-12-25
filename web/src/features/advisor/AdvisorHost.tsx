/** The assistant on every page: a blue circle in the corner, a short tip for the page, and the live talk. Mounted once, so a talk goes on when the page changes. */
import { clsx } from 'clsx'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useBusinessId, useSession } from '@/auth/session'
import { useGuide } from '@/features/guide/guide'
import { word } from '@/features/assistant/words'
import { createVoicePlayer } from '@/features/assistant/voicePlayer'
import { toast, useBreakpoint } from '@/ui'
import { Phone, Volume2, X } from '@/ui/icons'
import { note } from './actions'
import { adviseTalk, endTalk, startTalk, tellPage, useTalk } from './liveTalk'
import { LivePanel, STATE_ORB, STATE_WORD } from './LivePanel'
import { Orb } from './Orb'
import { rememberScreen, screenNow } from './screenFacts'
import { feedback } from '@/lib/feedback'
import { useMic } from '@/features/assistant/useRecorder'
import { listen, restLeft, talkEnded, useWake, WAKE_BAR } from './wakeWord'

import { closedTips, closeTipKey, tipsOn, type Tip } from './tips'
const SPOT = 'hx.orb.spot'
const ALOUD = 'hx.tips.aloud'
const spoken = new Set<string>()
const told = new Set<string>()
/** Read tips aloud by themselves: off until someone turns it on in Settings. */
export const tipsAloud = () => localStorage.getItem(ALOUD) === '1'
export const setTipsAloud = (on: boolean) => localStorage.setItem(ALOUD, on ? '1' : '0')

/** Start talking from anywhere. Where live voice is not possible the assistant page takes over with record-and-send. */
export function useStartTalk() {
  const bid = useBusinessId()
  const nav = useNavigate()
  const path = useLocation().pathname
  return async (onFallback?: () => void) => {
    if (!bid) return
    const r = await startTalk(bid, screenNow(path))
    const note = useTalk.getState().note
    if (r === 'fallback') { if (onFallback) onFallback(); else void nav('/assistant', { state: { talk: true } }) }
    else if (r === 'no' && note && !useTalk.getState().open) toast.info(note)
  }
}

/** The pages with advice of their own, and the record that is open on them. */
export function tipPage(path: string): [string, string | undefined] {
  const id = /[0-9a-f]{8}-[0-9a-f-]{27}/.exec(path)?.[0]
  if (/^\/(staff\/)?home$/.test(path)) return ['home', undefined]
  if (/^\/(staff\/)?stock$/.test(path)) return ['stock', undefined]
  if (/^\/(staff|stock)\/low-stock$/.test(path)) return ['low', undefined]
  if (path === '/purchase') return ['purchases', undefined]
  if (path === '/reports') return ['reports', undefined]
  if (id && path === `/catalog/item/${id}`) return ['item', id]
  if (id && path === `/purchase/detail/${id}`) return ['bill', id]
  if (id && path === `/supplier/${id}`) return ['supplier', id]
  return ['', undefined]
}

function useTip(bid: string | null | undefined, path: string, on: boolean): [Tip | null, () => void] {
  const [closed, setClosed] = useState(closedTips)
  const lang = useGuide((s) => s.lang)
  const [page, id] = tipPage(path)
  const q = useQuery({ queryKey: ['stock', bid, 'tip', page, id, lang, closed.join(',')], queryFn: ({ signal }) => api<Tip | null>(bizPath(bid!, '/agent/tip'), { query: { page, item_id: id, closed: closed.join(',') || undefined, lang }, signal }), enabled: on && !!bid && !!page && tipsOn(), staleTime: 5 * 60_000, retry: false })
  const tip = page && q.data && !closed.includes(q.data.key) ? q.data : null
  const close = () => {
    if (!tip) return
    setClosed(closeTipKey(tip.key))
  }
  return [tip, close]
}

const WakeDot = ({ className }: { className: string }) => <span role="img" aria-label="Listening for Hey Sri" data-testid="wake-dot" className={clsx('pointer-events-none size-3 rounded-full border-2 border-white bg-success', className)} />

/** Waits for "Hey Sri" while nothing else needs the microphone. True while it listens. */
function useWakeWord(begin: () => Promise<void>): boolean {
  const { on, screen, state } = useWake()
  const phase = useTalk((s) => s.phase)
  const recording = useMic((s) => s.recording)
  const [front, setFront] = useState(!document.hidden)
  const [touched, setTouched] = useState(() => !!navigator.userActivation?.hasBeenActive || matchMedia('(display-mode: standalone)').matches)
  const [round, setRound] = useState(0) // after a talk that did not begin, and after a rest
  const go = useRef(begin)
  useEffect(() => { go.current = begin })
  useEffect(() => {
    const see = () => setFront(!document.hidden)
    document.addEventListener('visibilitychange', see)
    return () => document.removeEventListener('visibilitychange', see)
  }, [])
  useEffect(() => {
    if (!on || touched) return
    const t = () => setTouched(true)
    window.addEventListener('pointerdown', t, { once: true, capture: true })
    return () => window.removeEventListener('pointerdown', t, { capture: true })
  }, [on, touched])
  const free = on && front && touched && phase === 'off' && !recording
  useEffect(() => {
    if (!free) return
    const rest = restLeft()
    if (rest) { useWake.setState({ state: 'resting' }); const t = window.setTimeout(() => setRound((r) => r + 1), rest); return () => window.clearTimeout(t) }
    return listen(() => {
      byWake.current = useTalk.getState().log.length
      feedback('scan')
      void go.current().finally(() => { if (useTalk.getState().phase === 'off') setRound((r) => r + 1) })
    }, WAKE_BAR)
  }, [free, round])
  // A talk it opened in which nobody said anything was a wrong wake.
  const byWake = useRef(-1)
  useEffect(() => {
    if (phase !== 'off' || byWake.current < 0) return
    const spoke = useTalk.getState().log.slice(byWake.current).some((l) => l.role === 'user')
    byWake.current = -1
    if (talkEnded(spoke)) toast.info('It is noisy here. "Hey Sri" rests for 10 minutes. Tap the circle to talk.')
  }, [phase])
  // A phone on the counter: keep the screen on while it listens.
  useEffect(() => {
    if (!on || !screen || !front || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | undefined, gone = false
    navigator.wakeLock.request('screen').then((l) => { if (gone) void l.release(); else lock = l }).catch(() => undefined)
    return () => { gone = true; void lock?.release().catch(() => undefined) }
  }, [on, screen, front])
  return state === 'listening'
}

export function AdvisorHost({ hidden }: { hidden: boolean }) {
  const bid = useBusinessId()
  const bp = useBreakpoint()
  const path = useLocation().pathname
  const signedIn = useSession((s) => !!s.business)
  const start = useStartTalk()
  const lang = useGuide((s) => s.lang)
  const phase = useTalk((s) => s.phase)
  const open = useTalk((s) => s.open)
  const level = useTalk((s) => s.level)
  const waiting = useTalk((s) => !!(s.card || s.count || s.items || s.change))
  const talking = phase !== 'off'
  const wake = useWakeWord(() => start())
  const [tip, dropTip] = useTip(bid, path, !hidden && (talking || !open))
  const [player] = useState(() => createVoicePlayer(() => undefined))
  const [ready, setReady] = useState('') // the tip slides in a moment after the page, so it never fights the first look or tap
  useEffect(() => { const t = window.setTimeout(() => setReady(path), 1200); return () => window.clearTimeout(t) }, [path])
  useEffect(() => () => player.stop(), [player, path])
  const closeTip = () => { player.stop(); dropTip(); setReady('') } // one tip a visit: closing it must not bring the next one
  // Gone to another page on a phone: the page is shown, the talk goes on in the small circle.
  const was = useRef(path)
  useEffect(() => { if (was.current !== path) { was.current = path; if (bp === 'phone' && !waiting) useTalk.setState({ open: false }) } }, [path, bp, waiting])
  // The voice is told about a new page once the page has its name.
  useEffect(() => { if (!talking) return; const t = window.setTimeout(() => tellPage(screenNow(path)), 700); return () => window.clearTimeout(t) }, [path, talking])
  // For "what did I do?": each page once it has its name.
  useEffect(() => { const t = window.setTimeout(() => note(`Opened the page ${screenNow(path).page}`), 700); return () => window.clearTimeout(t) }, [path])
  // While a talk is on, the advice of the page is said, not shown: one time.
  const advice = talking && tip && ready === path ? tip : null
  useEffect(() => { if (advice && !told.has(advice.key)) { told.add(advice.key); adviseTalk(advice.text) } }, [advice])
  // Leaving for the assistant's page: what was on the screen is kept for the typed question.
  useEffect(() => {
    const keep = (e: Event) => { if ((e.target as Element | null)?.closest?.('a,button')) rememberScreen(path) }
    document.addEventListener('click', keep, true)
    return () => document.removeEventListener('click', keep, true)
  }, [path])
  useEffect(() => () => { if (useTalk.getState().phase !== 'off') endTalk() }, []) // signed out

  // The circle can be moved up or down, and to the other side.
  const [spot, setSpot] = useState<{ side: 'left' | 'right'; up: number }>(() => { try { const v = JSON.parse(localStorage.getItem(SPOT) ?? 'null') as { side: 'left' | 'right'; up: number } | null; return v && Number.isFinite(v.up) ? { side: v.side === 'left' ? 'left' : 'right', up: Math.max(0, v.up) } : { side: 'right', up: 0 } } catch { return { side: 'right', up: 0 } } })
  const [pull, setPull] = useState<{ x: number; y: number } | null>(null)
  const from = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const drop = () => {
    const f = from.current
    from.current = null
    if (!f?.moved || !pull) { setPull(null); return }
    const limit = window.innerHeight - 220
    const next = { side: Math.abs(pull.x) > window.innerWidth / 3 ? (spot.side === 'right' ? 'left' : 'right') : spot.side, up: Math.max(0, Math.min(limit, spot.up - pull.y)) } as const
    setSpot(next)
    setPull(null)
    try { localStorage.setItem(SPOT, JSON.stringify(next)) } catch { /* private mode */ }
  }
  const dragged = useRef(false)
  const showTip = !!tip && ready === path && !talking && !open && !hidden
  const aloud = showTip ? tip.key : ''
  const text = tip?.text ?? ''
  // A phone allows sound only after the first touch; each tip is read once, never over a talk.
  useEffect(() => {
    if (!aloud || !tipsAloud() || spoken.has(aloud) || !navigator.userActivation?.hasBeenActive || document.hidden) return
    spoken.add(aloud)
    void player.speak(text)
  }, [aloud, text, player])
  if (!bid || !signedIn) return null
  if (open) return <LivePanel bid={bid} bp={bp} onTalk={() => void start()} />
  if (hidden && !talking) return wake ? <WakeDot className="fixed bottom-2 left-1/2 z-30" /> : null
  const tap = () => { if (dragged.current) { dragged.current = false; return } if (talking) useTalk.setState({ open: true }); else void start() }
  return (
    <div
      data-testid="advisor" className={clsx('pointer-events-none fixed z-30 flex max-w-[calc(100vw-2rem)] items-end gap-2', spot.side === 'right' ? 'right-4 desktop:right-6' : 'left-4 flex-row-reverse desktop:left-6')}
      style={{ bottom: `calc(var(--nav-h, 0.5rem) + 0.875rem + ${spot.up}px)`, transform: pull ? `translate(${pull.x}px, ${pull.y}px)` : undefined }}
    >
      {showTip && tip && (
        <div role="status" data-testid="advisor-tip" className="pop-in pointer-events-auto mb-1 min-w-0 max-w-[272px] rounded-2xl border border-border bg-card py-2 pr-1 pl-3.5 shadow-lg">
          <div className="flex items-start gap-1">
            <p className="min-w-0 flex-1 py-1 text-[15px] leading-5 font-medium text-text">{tip.text}</p>
            <button type="button" onClick={closeTip} aria-label="Close tip" className="-mt-1 grid size-9 shrink-0 place-items-center rounded-full text-muted"><X className="size-4" aria-hidden /></button>
          </div>
          <div className="flex items-center gap-1">
            {tip.to?.startsWith('tel:') ? <a href={tip.to} className="inline-flex min-h-10 items-center gap-1.5 text-[15px] font-semibold text-primary"><Phone className="size-4" aria-hidden />{word(tip.label ?? '', lang)}</a> : tip.to && tip.label && <Link to={tip.to} onClick={closeTip} className="inline-flex min-h-10 items-center text-[15px] font-semibold text-primary">{word(tip.label, lang)}</Link>}
            <span className="flex-1" />
            <button type="button" onClick={() => void player.speak(tip.text)} aria-label="Read the tip aloud" className="grid size-9 shrink-0 place-items-center rounded-full text-muted"><Volume2 className="size-4" aria-hidden /></button>
          </div>
        </div>
      )}
      <button
        type="button" onClick={tap} aria-label={talking ? `${STATE_WORD[phase]}. Open the talk` : 'Talk to the assistant'} data-testid="advisor-circle" data-phase={phase}
        onPointerDown={(e) => { from.current = { x: e.clientX, y: e.clientY, moved: false }; dragged.current = false; e.currentTarget.setPointerCapture(e.pointerId) }}
        onPointerMove={(e) => { const f = from.current; if (!f) return; const x = e.clientX - f.x, y = e.clientY - f.y; if (f.moved || Math.hypot(x, y) > 10) { f.moved = true; dragged.current = true; setPull({ x, y }) } }}
        onPointerUp={drop} onPointerCancel={drop}
        className="pointer-events-auto relative grid shrink-0 touch-none place-items-center rounded-full"
      >
        <Orb state={STATE_ORB[phase]} level={level} size={52} />
        {wake && <WakeDot className="absolute right-0.5 bottom-0.5" />}
        {talking && <span className="absolute -top-6 rounded-full bg-text px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-white">{STATE_WORD[phase]}</span>}
      </button>
    </div>
  )
}
