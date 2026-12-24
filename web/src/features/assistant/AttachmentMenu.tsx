/** The "+" menu of the message line. */
import { Camera, ImageUp, Plus, Repeat2, ShoppingCart, type LucideIcon } from '@/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

interface Entry { label: string; hint: string; icon: LucideIcon; action: () => void; testid?: string }

export function AttachmentMenu({ onStart, onRepeat }: { onStart: () => void; onRepeat: () => void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const nav = useNavigate()
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  // The bill reader (/purchase/scan-draft) is the app's existing bill upload; it reads a photo and opens a purchase draft.
  const entries: Entry[] = [
    { label: 'Scan a bill with the camera', hint: 'Reads the bill into a purchase draft', icon: Camera, action: () => nav('/purchase/scan-draft') },
    { label: 'Upload a bill photo', hint: 'JPG or PNG from your phone or computer', icon: ImageUp, action: () => nav('/purchase/scan-draft') },
    { label: 'Start a purchase', hint: 'Say or type what you bought', icon: ShoppingCart, action: onStart },
    { label: 'Repeat last purchase', hint: "Copy a supplier's last order", icon: Repeat2, action: onRepeat, testid: 'assistant-repeat-toggle' },
  ]
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Add"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="attach-button"
        className="grid size-11 shrink-0 place-items-center rounded-full text-text transition hover:bg-surface2"
      >
        <Plus className={`size-5 transition-transform motion-reduce:transition-none ${open ? 'rotate-45' : ''}`} />
      </button>
      {open && (
        <div role="menu" data-testid="attach-menu" className="absolute bottom-14 left-0 z-20 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-card p-1.5 shadow-lg">
          {entries.map((e) => (
            <button
              key={e.label}
              type="button"
              role="menuitem"
              data-testid={e.testid}
              onClick={() => { setOpen(false); e.action() }}
              className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-surface2"
            >
              <e.icon className="size-5 shrink-0 text-text" aria-hidden />
              <span className="min-w-0">
                <span className="block truncate text-base font-semibold text-text">{e.label}</span>
                <span className="block truncate text-sm text-muted">{e.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
