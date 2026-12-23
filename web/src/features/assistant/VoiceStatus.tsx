/** Live state of the voice chat. Listening is drawn inside the composer (VoiceWaveform); this strip shows thinking, speaking and errors.
 * Motion uses only transform/opacity and is replaced by words when the user asks for reduced motion. */
import { AlertCircle, RotateCcw, Square, Volume2, X } from '@/ui/icons'
import { Button } from '@/ui'

export type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error'

const BARS = 21

/** Bars that follow the real mic level (listening) or a travelling pulse (speaking). */
export function VoiceWaveform({ mode, level, tone = 'primary' }: { mode: 'listening' | 'speaking'; level: number[]; tone?: 'primary' | 'error' }) {
  return (
    <div className="flex h-8 items-center gap-[3px]" aria-hidden data-testid="voice-waveform">
      {Array.from({ length: BARS }, (_, i) => {
        const h = mode === 'listening' ? Math.max(0.12, Math.min(1, (level[i % level.length] ?? 0) * (1 - Math.abs(i - BARS / 2) / BARS))) : 0.5
        return (
          <span
            key={i}
            data-testid="voice-bar"
            className={`h-full w-[3px] origin-center rounded-full ${tone === 'error' ? 'bg-error' : 'bg-primary'} ${mode === 'speaking' ? 'animate-pulse motion-reduce:animate-none' : ''}`}
            style={{ transform: `scaleY(${h})`, animationDelay: mode === 'speaking' ? `${(i % 7) * 90}ms` : undefined, transition: 'transform 80ms linear' }}
          />
        )
      })}
    </div>
  )
}

const PILLS = 7

/** Meta-AI-style voice mode: seven rounded pills that grow with the real mic level, or pulse while a reply is playing. */
export function VoicePills({ level, mode = 'listening' }: { level: number[]; mode?: 'listening' | 'speaking' }) {
  return (
    <div className="flex h-28 items-center justify-center gap-3" aria-hidden data-testid="voice-waveform">
      {Array.from({ length: PILLS }, (_, i) => {
        const raw = level[Math.round((i / (PILLS - 1)) * (level.length - 1))] ?? 0
        const h = mode === 'speaking' ? 0.7 - Math.abs(i - (PILLS - 1) / 2) * 0.12 : Math.max(0.22, Math.min(1, raw * 1.8 * (1 - Math.abs(i - (PILLS - 1) / 2) * 0.12)))
        return (
          <span
            key={i}
            data-testid="voice-bar"
            className={`w-5 rounded-full bg-white/90 ${mode === 'speaking' ? 'animate-pulse motion-reduce:animate-none' : ''}`}
            style={{ height: `${Math.round(h * 100)}%`, minHeight: '1.25rem', transition: 'height 90ms linear', animationDelay: mode === 'speaking' ? `${i * 110}ms` : undefined }}
          />
        )
      })}
    </div>
  )
}

export function VoiceStatus({ state, error, onStop, onRetry, onDismiss, level }: { state: VoiceState; error?: string; onStop: () => void; onRetry?: () => void; onDismiss?: () => void; level: number[] }) {
  if (state === 'idle' || state === 'listening' || state === 'thinking') return null
  if (state === 'error') {
    return (
      <div data-testid="voice-status" data-state="error" role="alert" className="flex min-h-14 items-center gap-3 rounded-xl bg-error-bg px-3 py-2">
        <AlertCircle className="size-5 shrink-0 text-error" aria-hidden />
        <p className="min-w-0 flex-1 text-sm font-semibold text-text" data-testid="voice-status-text">{error || 'Something went wrong.'}</p>
        {onRetry && <Button variant="secondary" onClick={onRetry} icon={<RotateCcw className="size-4" />} className="min-h-12" data-testid="voice-retry">Retry</Button>}
        {onDismiss && <button type="button" onClick={onDismiss} aria-label="Dismiss" className="grid size-12 shrink-0 place-items-center rounded-full text-muted hover:bg-border"><X className="size-5" /></button>}
      </div>
    )
  }
  const label = 'Speaking'
  return (
    <div data-testid="voice-status" data-state={state} role="status" aria-live="polite" className="flex min-h-14 items-center gap-3 rounded-xl bg-surface2 px-3 py-2">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-card text-text" aria-hidden>
        <Volume2 className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        {state === 'speaking' && <VoiceWaveform mode="speaking" level={level} />}
        <p className="truncate text-sm font-semibold text-text" data-testid="voice-status-text">{label}</p>
      </div>
      {state === 'speaking' && (
        <button type="button" onClick={onStop} aria-label="Stop speaking" data-testid="voice-stop" className="grid size-12 shrink-0 place-items-center rounded-full bg-card text-text">
          <Square className="size-5" />
        </button>
      )}
    </div>
  )
}

/** "Thinking" lives in the thread, where the answer will appear. */
export function ThinkingBubble({ step }: { step: string }) {
  const label = `${step && step !== 'Thinking' ? step : 'Understanding your request'}…`
  return (
    <div className="flex justify-start" data-testid="thinking-bubble" data-state="thinking" role="status" aria-live="polite">
      <p className="flex items-center gap-2 rounded-2xl bg-surface2 px-4 py-3 text-base text-muted">
        <span className="flex gap-1" aria-hidden>
          {[0, 1, 2].map((i) => <span key={i} className="size-2 rounded-full bg-primary animate-bounce motion-reduce:animate-none" style={{ animationDelay: `${i * 150}ms` }} />)}
        </span>
        <span data-testid="thinking-text">{label}</span>
      </p>
    </div>
  )
}
