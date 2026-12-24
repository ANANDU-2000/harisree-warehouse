/** The assistant's one slim line: +, text, and the circle that starts a live talk. With text in it, the circle's place is Send. */
import { Send } from '@/ui/icons'
import { useEffect, useRef } from 'react'
import { Orb } from '@/features/advisor/Orb'
import { useGuide } from '@/features/guide/guide'
import { word } from './words'
import { AttachmentMenu } from './AttachmentMenu'

const MAX_HEIGHT = 140

export function ChatInput(p: { value: string; onChange: (v: string) => void; onSend: () => void; busy: boolean; onStart: () => void; onRepeat: () => void; onLive: () => void }) {
  const lang = useGuide((s) => s.lang)
  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [p.value])
  const typed = p.value.trim() !== ''
  return (
    <form
      data-testid="chat-composer"
      className="flex items-end gap-1 rounded-[26px] border border-border bg-card p-[3px] shadow-[0_2px_12px_-4px_rgb(0_0_0/0.12)] focus-within:border-primary"
      onSubmit={(e) => { e.preventDefault(); p.onSend() }}
    >
      <AttachmentMenu onStart={() => { p.onStart(); ta.current?.focus() }} onRepeat={p.onRepeat} />
      <textarea
        ref={ta}
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); p.onSend() } }}
        rows={1}
        maxLength={1000}
        placeholder={word('Ask or tell me anything', lang)}
        aria-label="Message"
        style={{ outline: 'none' }} // the rounded line shows the focus colour; the global square outline would sit inside it
        className="block min-h-11 min-w-0 flex-1 resize-none bg-transparent px-1 py-2.5 text-base leading-6 text-text placeholder:text-muted focus:outline-none"
      />
      {typed || p.busy ? (
        <button type="submit" disabled={p.busy || !typed} aria-label="Send" data-testid="assistant-send" className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-white disabled:bg-surface2 disabled:text-muted">
          <Send className="size-5" aria-hidden />
        </button>
      ) : (
        <button type="button" onClick={p.onLive} aria-label="Talk live" title="Talk live" data-testid="assistant-live" className="grid size-11 shrink-0 place-items-center rounded-full"><Orb size={36} /></button>
      )}
    </form>
  )
}
