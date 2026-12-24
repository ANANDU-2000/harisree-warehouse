/** State of the voice in the chat: a reply being read aloud (with Stop) or a problem (with Retry). */
import { AlertCircle, RotateCcw, Square, X } from '@/ui/icons'
import { Orb } from '@/features/advisor/Orb'
import { useGuide } from '@/features/guide/guide'
import { Button } from '@/ui'
import { word } from './words'

export type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'error'

export function VoiceStatus({ state, error, onStop, onRetry, onDismiss }: { state: VoiceState; error?: string; onStop: () => void; onRetry?: () => void; onDismiss?: () => void }) {
  const lang = useGuide((s) => s.lang)
  if (state === 'idle' || state === 'listening' || state === 'thinking') return null
  if (state === 'error') {
    return (
      <div data-testid="voice-status" data-state="error" role="alert" className="flex min-h-14 items-center gap-3 rounded-xl bg-error-bg px-3 py-2">
        <AlertCircle className="size-5 shrink-0 text-error" aria-hidden />
        <p className="min-w-0 flex-1 text-sm font-semibold text-text" data-testid="voice-status-text">{error || word('Something went wrong.', lang)}</p>
        {onRetry && <Button variant="secondary" onClick={onRetry} icon={<RotateCcw className="size-4" />} className="min-h-12" data-testid="voice-retry">{word('Retry', lang)}</Button>}
        {onDismiss && <button type="button" onClick={onDismiss} aria-label="Dismiss" className="grid size-12 shrink-0 place-items-center rounded-full text-muted hover:bg-border"><X className="size-5" /></button>}
      </div>
    )
  }
  const label = word('Speaking', lang)
  return (
    <div data-testid="voice-status" data-state={state} role="status" aria-live="polite" className="flex min-h-14 items-center gap-3 rounded-xl bg-surface2 px-3 py-2">
      <Orb state="speaking" size={36} />
      <div className="min-w-0 flex-1">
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
  const lang = useGuide((s) => s.lang)
  const label = `${step && step !== word('Thinking', lang) ? step : word('Understanding your request', lang)}…`
  return (
    <div className="flex justify-start" data-testid="thinking-bubble" data-state="thinking" role="status" aria-live="polite">
      <p className="flex items-center gap-3 py-1 text-base text-muted">
        <Orb state="thinking" size={28} />
        <span data-testid="thinking-text">{label}</span>
      </p>
    </div>
  )
}
