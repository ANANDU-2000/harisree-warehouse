/** Live conversation: the big circle. Full screen on phones, a bar in place of the message line on larger screens so the chat stays visible.
 *  Every state is a real one (mic on, request running, voice playing) and is always written in words too. */
import { Check, Mic, X } from '@/ui/icons'
import { useEffect } from 'react'
import { useGuide } from '@/features/guide/guide'
import { word } from './words'
import { loudness, Orb, type OrbState } from '@/features/advisor/Orb'

export type LivePhase = 'starting' | 'listening' | 'thinking' | 'speaking' | 'paused'

export const LIVE_LABEL: Record<LivePhase, string> = { starting: 'Connecting…', listening: 'Listening', thinking: 'Thinking…', speaking: 'Speaking', paused: 'Paused. Tap the circle to talk' }
const MAIN: Record<LivePhase, string> = { starting: 'Connecting', listening: 'Send now', thinking: 'Cancel and talk again', speaking: 'Interrupt and talk', paused: 'Talk' }
export const ORB: Record<LivePhase, OrbState> = { starting: 'thinking', listening: 'listening', thinking: 'thinking', speaking: 'speaking', paused: 'idle' }

export function LiveVoice(p: { variant: 'full' | 'bar'; phase: LivePhase; level: number[]; heard: string; reply: string; step: string; onMain: () => void; onEnd: () => void }) {
  const { onEnd, phase } = p
  const lang = useGuide((s) => s.lang)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onEnd() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onEnd])
  const label = phase === 'thinking' && p.step ? `${p.step}…` : word(LIVE_LABEL[phase], lang)
  const lv = phase === 'listening' ? loudness(p.level) : 0
  const main = (size: number) => (
    <button type="button" onClick={p.onMain} disabled={phase === 'starting'} aria-label={MAIN[phase]} data-testid="live-main" className="grid shrink-0 place-items-center rounded-full"><Orb state={ORB[phase]} level={lv} size={size} /></button>
  )
  if (p.variant === 'full') {
    return (
      <div role="dialog" aria-modal="true" aria-label="Live conversation" data-testid="live-voice" data-phase={phase} className="fixed inset-0 z-50 flex flex-col bg-white">
        <div className="flex min-h-0 flex-1 flex-col justify-end gap-3 overflow-y-auto px-6 pt-[max(1.5rem,env(safe-area-inset-top))] pb-8 text-center">
          {p.heard && <p className="text-base text-muted" data-testid="live-heard">{p.heard}</p>}
          {p.reply && <p className="text-xl leading-snug font-medium break-words whitespace-pre-wrap text-text" data-testid="live-reply">{p.reply}</p>}
        </div>
        <div className="grid justify-items-center gap-6 pt-6">
          {main(148)}
          <p className="min-h-7 px-6 text-center text-lg font-semibold text-text" role="status" aria-live="polite" data-testid="live-label">{label}</p>
        </div>
        <div className="flex justify-center gap-6 pt-8 pb-[max(1.75rem,env(safe-area-inset-bottom))]">
          <button type="button" autoFocus onClick={onEnd} aria-label="End live conversation" data-testid="live-end" className="grid size-14 place-items-center rounded-full bg-surface2 text-text"><X className="size-6" aria-hidden /></button>
          <button type="button" onClick={p.onMain} disabled={phase === 'starting'} aria-hidden tabIndex={-1} className="grid size-14 place-items-center rounded-full bg-surface2 text-text disabled:opacity-50">{phase === 'listening' ? <Check className="size-6" /> : <Mic className="size-6" />}</button>
        </div>
      </div>
    )
  }
  return (
    <div role="group" aria-label="Live conversation" data-testid="live-voice" data-phase={phase} className="flex items-center gap-4 rounded-[28px] border border-border bg-card p-2 pl-3 shadow-[0_2px_12px_-4px_rgb(0_0_0/0.12)]">
      {main(52)}
      <p className="min-w-0 flex-1 truncate text-base font-semibold text-text" role="status" aria-live="polite" data-testid="live-label">{label}</p>
      <button type="button" onClick={onEnd} aria-label="End live conversation" data-testid="live-end" className="grid size-11 shrink-0 place-items-center rounded-full bg-surface2 text-text"><X className="size-5" aria-hidden /></button>
    </div>
  )
}
