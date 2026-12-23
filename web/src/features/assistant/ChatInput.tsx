/** The assistant's composer: attach menu, auto-growing text box, mic and send. While recording it becomes a live waveform with timer, Cancel and Stop. */
import { AudioLines, Check, Mic, Send, X } from '@/ui/icons'
import { useEffect, useRef } from 'react'
import { AttachmentMenu } from './AttachmentMenu'
import { VoicePills, VoiceWaveform } from './VoiceStatus'

const MAX_HEIGHT = 160

export function ChatInput(p: {
  value: string
  onChange: (v: string) => void
  onSend: () => void
  busy: boolean
  recording: boolean
  level: number[]
  seconds: number
  onMic: () => void
  onStop: () => void
  onCancel: () => void
  onQuick: (text: string) => void
  onLive: () => void
  variant?: 'row' | 'card'
}) {
  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [p.value, p.recording])
  const clock = `${Math.floor(p.seconds / 60)}:${String(p.seconds % 60).padStart(2, '0')}`
  const card = p.variant === 'card'
  // Empty box: the main button starts a live conversation. With text in it, the same place is Send.
  const liveButton = !p.value.trim() && !p.busy && (
    <button type="button" onClick={p.onLive} aria-label="Talk live" title="Talk live" data-testid="assistant-live" className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-white">
      <AudioLines className="size-5" aria-hidden />
    </button>
  )
  const { recording, onCancel } = p
  useEffect(() => {
    if (!(card && recording)) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [card, recording, onCancel])

  if (card && p.recording) {
    // Phone voice mode (Meta AI style): full-screen dark, timer, animated pills, bottom dock.
    return (
      <div role="dialog" aria-modal="true" aria-label="Voice input" data-testid="voice-mode" className="fixed inset-0 z-50 flex flex-col bg-scanner text-white">
        <div className="pt-[max(1.25rem,env(safe-area-inset-top))] text-center" data-testid="composer-recording" role="status" aria-live="polite">
          <p className="text-base font-semibold">Harisree AI</p>
          <p className="text-sm tabular-nums text-white/70" data-testid="composer-timer">{clock}</p>
          <span className="sr-only">Listening. Tap the check to send, or the cross to cancel.</span>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center gap-10 px-6">
          <VoicePills level={p.level} />
          <p className="text-center text-xl font-medium leading-snug text-white/90">Listening… say what you bought or ask a question</p>
        </div>
        <div className="mx-auto mb-[max(1.5rem,env(safe-area-inset-bottom))] flex items-center gap-4 rounded-full bg-white/10 p-2.5">
          <button type="button" onClick={p.onCancel} aria-label="Cancel recording" data-testid="mic-cancel" className="grid size-14 place-items-center rounded-full bg-error text-white">
            <X className="size-6" />
          </button>
          <button type="button" onClick={p.onStop} aria-label="Stop and send recording" aria-pressed data-testid="assistant-mic" className="grid size-14 place-items-center rounded-full bg-white text-text">
            <Check className="size-6" />
          </button>
        </div>
      </div>
    )
  }

  if (card) {
    // Phone composer (Meta AI style): message on top, tools underneath.
    return (
      <form
        data-testid="chat-composer"
        className="rounded-2xl bg-surface2 p-3 transition focus-within:bg-card focus-within:ring-2 focus-within:ring-primary/30 motion-reduce:transition-none"
        onSubmit={(e) => { e.preventDefault(); p.onSend() }}
      >
        <textarea
          ref={ta}
          value={p.value}
          onChange={(e) => p.onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); p.onSend() } }}
          rows={1}
          maxLength={1000}
          placeholder="Ask Harisree AI anything..."
          aria-label="Message"
          style={{ outline: 'none' }}
          className="block max-h-40 min-h-10 w-full resize-none bg-transparent px-1 py-2 text-base text-text placeholder:text-muted focus:outline-none"
        />
        <div className="flex items-center gap-1 pt-1">
          <AttachmentMenu disabled={false} onQuick={p.onQuick} />
          <span className="flex-1" />
          <button type="button" onClick={p.onMic} aria-label="Start voice input" title="Start voice input" data-testid="assistant-mic" className="grid size-11 shrink-0 place-items-center rounded-full text-text transition hover:bg-border">
            <Mic className="size-5" />
          </button>
          {liveButton}
          {(p.value.trim() || p.busy) && (
            <button
              type="submit"
              disabled={p.busy || !p.value.trim()}
              aria-label="Send"
              data-testid="assistant-send"
              className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-white transition-opacity disabled:bg-border disabled:text-muted disabled:opacity-70"
            >
              <Send className="size-5" aria-hidden />
            </button>
          )}
        </div>
      </form>
    )
  }

  return (
    <form
      data-testid="chat-composer"
      className="flex items-end gap-2 rounded-2xl bg-surface2 p-2 transition focus-within:bg-card focus-within:ring-2 focus-within:ring-primary/30 motion-reduce:transition-none"
      onSubmit={(e) => { e.preventDefault(); p.onSend() }}
    >
      <AttachmentMenu disabled={p.recording} onQuick={p.onQuick} />
      {p.recording ? (
        <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-1" data-testid="composer-recording" role="status" aria-live="polite">
          <span className="size-3 shrink-0 animate-pulse rounded-full bg-error motion-reduce:animate-none" aria-hidden />
          <span className="w-11 shrink-0 text-base font-semibold tabular-nums text-text" data-testid="composer-timer">{clock}</span>
          <div className="min-w-0 flex-1 overflow-hidden"><VoiceWaveform mode="listening" level={p.level} tone="error" /></div>
          <span className="sr-only">Listening. Tap the check to send, or the cross to cancel.</span>
        </div>
      ) : (
        <textarea
          ref={ta}
          value={p.value}
          onChange={(e) => p.onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); p.onSend() } }}
          rows={1}
          maxLength={1000}
          placeholder="Ask Harisree AI anything..."
          aria-label="Message"
          style={{ outline: 'none' }} // the rounded box shows the focus ring; the global square outline would sit inside it
          className="block max-h-40 min-h-11 min-w-0 flex-1 resize-none bg-transparent px-1 py-2.5 text-base text-text placeholder:text-sm placeholder:text-muted focus:outline-none"
        />
      )}
      {p.recording ? (
        <>
          <button type="button" onClick={p.onCancel} aria-label="Cancel recording" data-testid="mic-cancel" className="grid size-11 shrink-0 place-items-center rounded-full bg-card text-muted hover:bg-border">
            <X className="size-5" />
          </button>
          <button type="button" onClick={p.onStop} aria-label="Stop and send recording" aria-pressed data-testid="assistant-mic" className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-white">
            <Check className="size-5" />
          </button>
        </>
      ) : (
        <>
          <button type="button" onClick={p.onMic} aria-label="Start voice input" title="Start voice input" data-testid="assistant-mic" className="grid size-11 shrink-0 place-items-center rounded-full text-text transition hover:bg-border">
            <Mic className="size-5" />
          </button>
          {liveButton}
          {(p.value.trim() || p.busy) && (
            <button
              type="submit"
              disabled={p.busy || !p.value.trim()}
              aria-label="Send"
              data-testid="assistant-send"
              className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-white transition-opacity disabled:bg-border disabled:text-muted disabled:opacity-70"
            >
              <Send className="size-5" aria-hidden />
            </button>
          )}
        </>
      )}
    </form>
  )
}
