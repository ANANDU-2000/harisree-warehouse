/** Live state of the voice chat: listening (real mic level), thinking (a request is running), speaking (a reply is playing). Motion uses only transform/opacity and is replaced by words when the user asks for reduced motion. */
import { Mic, Square, Volume2 } from 'lucide-react'

export type VoiceState = 'idle' | 'listening' | 'thinking' | 'speaking'

const BARS = 21

export function VoiceStatus({ state, level, seconds, step, onStop }: { state: VoiceState; level: number[]; seconds: number; step: string; onStop: () => void }) {
  if (state === 'idle') return null
  const label = state === 'listening' ? `Listening… ${seconds}s. Tap the square to send` : state === 'thinking' ? `${step || 'Thinking'}…` : 'Speaking'
  return (
    <div data-testid="voice-status" data-state={state} role="status" aria-live="polite" className="flex min-h-14 items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2">
      <span className={`grid size-10 shrink-0 place-items-center rounded-full ${state === 'listening' ? 'bg-error text-white' : 'bg-primary-soft text-primary'}`} aria-hidden>
        {state === 'listening' ? <Mic className="size-5" /> : state === 'speaking' ? <Volume2 className="size-5" /> : <Square className="size-4 opacity-0" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex h-8 items-center gap-[3px]" aria-hidden>
          {state === 'thinking'
            ? [0, 1, 2].map((i) => (
                <span key={i} className="size-2.5 rounded-full bg-primary animate-bounce motion-reduce:animate-none" style={{ animationDelay: `${i * 150}ms` }} />
              ))
            : Array.from({ length: BARS }, (_, i) => {
                // Listening: the real mic level, spread so the middle bars move most. Speaking: a travelling pulse.
                const h = state === 'listening' ? Math.max(0.12, Math.min(1, (level[i % level.length] ?? 0) * (1 - Math.abs(i - BARS / 2) / BARS))) : 0.5
                return (
                  <span
                    key={i}
                    data-testid="voice-bar"
                    className={`h-full w-[3px] origin-center rounded-full ${state === 'listening' ? 'bg-error' : 'bg-primary animate-pulse motion-reduce:animate-none'}`}
                    style={{ transform: `scaleY(${h})`, animationDelay: state === 'speaking' ? `${(i % 7) * 90}ms` : undefined, transition: 'transform 80ms linear' }}
                  />
                )
              })}
        </div>
        <p className="truncate text-sm font-semibold text-text" data-testid="voice-status-text">{label}</p>
      </div>
      {state === 'speaking' && (
        <button type="button" onClick={onStop} aria-label="Stop speaking" data-testid="voice-stop" className="grid size-12 shrink-0 place-items-center rounded-full border border-border bg-surface text-text">
          <Square className="size-5" />
        </button>
      )}
    </div>
  )
}
