/** Live conversation: full screen on phones, a bar in place of the message box on larger screens so the chat stays visible.
 *  Every state is a real one (mic on, request running, voice playing) and is always written in words too. */
import { Check, Mic, X } from '@/ui/icons'
import { useEffect } from 'react'
import { VoicePills, VoiceWaveform } from './VoiceStatus'

export type LivePhase = 'starting' | 'listening' | 'thinking' | 'speaking' | 'paused'

const LABEL: Record<LivePhase, string> = { starting: 'Opening the microphone…', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking', paused: 'Paused' }
const HINT: Record<LivePhase, string> = {
  starting: 'Allow the microphone if asked',
  listening: 'I answer when you stop talking',
  thinking: 'Your answer is on the way',
  speaking: 'Tap the mic to interrupt',
  paused: 'Tap the mic to talk',
}
const MAIN: Record<LivePhase, string> = { starting: 'Opening the microphone', listening: 'Send now', thinking: 'Cancel and talk again', speaking: 'Interrupt and talk', paused: 'Talk' }

export function LiveVoice(p: {
  variant: 'full' | 'bar'
  phase: LivePhase
  level: number[]
  heard: string
  reply: string
  step: string
  onMain: () => void
  onEnd: () => void
}) {
  const { onEnd, phase } = p
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onEnd() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onEnd])
  const label = phase === 'thinking' && p.step ? `${p.step}…` : LABEL[phase]
  const mode = phase === 'speaking' ? 'speaking' : 'listening'
  const icon = phase === 'listening' ? <Check className="size-6" aria-hidden /> : <Mic className="size-6" aria-hidden />

  if (p.variant === 'full') {
    return (
      <div role="dialog" aria-modal="true" aria-label="Live conversation" data-testid="live-voice" data-phase={phase} className="fixed inset-0 z-50 flex flex-col bg-scanner text-white">
        <div className="pt-[max(1.25rem,env(safe-area-inset-top))] text-center">
          <p className="text-base font-semibold">Harisree AI</p>
          <p className="text-sm text-white/70" role="status" aria-live="polite" data-testid="live-label">{label}</p>
        </div>
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-8 px-6 py-6">
          <VoicePills level={p.level} mode={mode} />
          <div className="flex min-h-0 w-full max-w-md flex-col gap-3 overflow-y-auto text-center">
            {p.heard && <p className="text-base text-white/70" data-testid="live-heard">{p.heard}</p>}
            {p.reply && <p className="whitespace-pre-wrap break-words text-xl font-medium leading-snug" data-testid="live-reply">{p.reply}</p>}
          </div>
          <p className="text-center text-base text-white/70">{HINT[phase]}</p>
        </div>
        <div className="mx-auto mb-[max(1.5rem,env(safe-area-inset-bottom))] flex items-center gap-4 rounded-full bg-white/10 p-2.5">
          <button type="button" autoFocus onClick={onEnd} aria-label="End live conversation" data-testid="live-end" className="grid size-14 place-items-center rounded-full bg-error text-white"><X className="size-6" aria-hidden /></button>
          <button type="button" onClick={p.onMain} disabled={phase === 'starting'} aria-label={MAIN[phase]} data-testid="live-main" className="grid size-14 place-items-center rounded-full bg-white text-text disabled:opacity-60">{icon}</button>
        </div>
      </div>
    )
  }
  return (
    <div role="group" aria-label="Live conversation" data-testid="live-voice" data-phase={phase} className="flex items-center gap-3 rounded-2xl bg-surface2 p-3">
      <div className="hidden w-32 shrink-0 justify-center sm:flex"><VoiceWaveform mode={mode} level={p.level} tone={phase === 'listening' ? 'error' : 'primary'} /></div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-semibold text-text" role="status" aria-live="polite" data-testid="live-label">{label}</p>
        <p className="line-clamp-2 text-sm text-muted">{HINT[phase]}</p>
      </div>
      <button type="button" onClick={p.onMain} disabled={phase === 'starting'} aria-label={MAIN[phase]} title={MAIN[phase]} data-testid="live-main" className="grid size-12 shrink-0 place-items-center rounded-full bg-primary text-white disabled:bg-border disabled:text-muted">{icon}</button>
      <button type="button" onClick={onEnd} aria-label="End live conversation" data-testid="live-end" className="flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-card px-4 font-semibold text-error"><X className="size-5" aria-hidden /> End</button>
    </div>
  )
}
