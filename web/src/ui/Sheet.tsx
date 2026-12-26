import { GuideButton } from '@/features/guide/GuideButton'
import { clsx } from 'clsx'
import { ArrowLeft, X } from '@/ui/icons'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useBreakpoint } from './useBreakpoint'

/**
 * One sheet for the whole app (replaces Flutter showHexaBottomSheet):
 * slide-up bottom sheet on phones, centered dialog on tablet/desktop (`size` md 520px / lg 720px).
 * `size="full"` is a full-screen page with a back arrow, for entry forms: large fields, nothing behind it to distract.
 * Built on <dialog> for focus trap + Esc. Footer stays pinned so the main action is always visible.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
  guide,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  size?: 'md' | 'lg' | 'full'
  /** full size only: the voice guide topic behind a "?" in the header */
  guide?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const bp = useBreakpoint()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  const full = size === 'full'
  const phone = bp === 'phone'
  // iOS-style: drag the handle/title down to dismiss; releases past 110px close, otherwise it springs back.
  const drag = useRef({ y0: 0, dy: 0, on: false })
  // Capturing the pointer from a tap on Close would swallow its click.
  const dragStart = (e: React.PointerEvent) => { if ((e.target as Element).closest('button')) return; drag.current = { y0: e.clientY, dy: 0, on: true }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) }
  const dragMove = (e: React.PointerEvent) => {
    if (!drag.current.on || !ref.current) return
    drag.current.dy = Math.max(0, e.clientY - drag.current.y0)
    ref.current.style.transition = 'none'
    ref.current.style.transform = `translateY(${drag.current.dy}px)`
  }
  const dragEnd = () => {
    const el = ref.current
    if (!drag.current.on || !el) return
    drag.current.on = false
    el.style.transition = 'transform .22s cubic-bezier(.2,.8,.2,1)'
    if (drag.current.dy > 110) { el.style.transform = 'translateY(100%)'; setTimeout(() => { el.style.transform = ''; el.style.transition = ''; onClose() }, 180) }
    else { el.style.transform = ''; setTimeout(() => { el.style.transition = '' }, 230) }
  }
  // Keyboard: lift the sheet above it, cap its height to the visible area (visualViewport), keep the focused field in view.
  const [kb, setKb] = useState({ lift: 0, h: 0 })
  useEffect(() => {
    const vv = window.visualViewport
    const el = ref.current
    if (!open || !phone || !vv || !el) return
    const sync = () => setKb({ lift: Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)), h: Math.round(vv.height) })
    sync()
    vv.addEventListener('resize', sync)
    vv.addEventListener('scroll', sync)
    const onFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null
      // A typeahead goes to the top, so its suggestion list has the room under it.
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) setTimeout(() => t.scrollIntoView({ block: t.getAttribute('role') === 'combobox' ? 'start' : 'center', behavior: 'smooth' }), 250)
    }
    el.addEventListener('focusin', onFocus)
    return () => { vv.removeEventListener('resize', sync); vv.removeEventListener('scroll', sync); el.removeEventListener('focusin', onFocus); setKb({ lift: 0, h: 0 }) }
  }, [open, phone])
  // With the keyboard up, the home-indicator inset sits under the keyboard: drop it and tighten the footer,
  // so the buttons sit right above the keyboard and the form keeps its room.
  const kbOpen = phone && kb.lift > 60
  return (
    <dialog
      data-keyboard={kbOpen ? 'open' : undefined}
      ref={ref}
      onClose={onClose}
      // Esc / Android back: ask the owner first, so a form can offer "keep editing" without vanishing.
      onCancel={(e) => { if (e.target === ref.current) { e.preventDefault(); onClose() } }}
      onClick={(e) => !full && e.target === ref.current && onClose()}
      aria-label={title}
      style={!full && phone && kb.lift > 0 ? { bottom: kb.lift } : undefined}
      className={clsx(
        'max-h-none max-w-none p-0 text-text',
        full ? 'sheet-full m-0 h-dvh w-screen border-0 bg-white' : 'glass-blur border border-white/60 bg-white/90 backdrop:bg-black/40 backdrop:backdrop-blur-[2px]',
        !full && (phone
          ? 'sheet-phone m-0 top-auto bottom-0 w-full rounded-t-[28px]'
          : clsx('sheet-desk m-auto rounded-2xl shadow-2xl', size === 'lg' ? 'w-[min(720px,calc(100vw-2rem))]' : 'w-[min(448px,calc(100vw-2rem))]')),
      )}
    >
      {open && full && (
        <div className="flex h-dvh flex-col" style={phone && kb.h > 0 ? { height: kb.h } : undefined}>
          <header className="border-b border-border pt-[env(safe-area-inset-top)]">
            <div className="mx-auto flex min-h-15 w-full max-w-2xl items-center gap-1 px-2">
              <button type="button" onClick={onClose} aria-label="Close" className="grid size-12 shrink-0 place-items-center rounded-full hover:bg-surface2"><ArrowLeft className="size-6" /></button>
              <h2 className="min-w-0 flex-1 text-xl font-bold">{title}</h2>
              {guide && <GuideButton topic={guide} className="grid size-12 shrink-0 place-items-center rounded-full text-body hover:bg-surface2" />}
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"><div className="mx-auto w-full max-w-2xl px-4 py-5">{children}</div></div>
          {footer && <div data-testid="sheet-footer" className={clsx('border-t border-border', !kbOpen && 'pb-[env(safe-area-inset-bottom)]')}><div className={clsx('btn-fill mx-auto w-full max-w-2xl', kbOpen ? 'px-4 py-2' : 'p-4')}>{footer}</div></div>}
        </div>
      )}
      {open && !full && (
        <div className={clsx('flex flex-col', phone ? 'max-h-[88dvh]' : 'max-h-[min(86dvh,820px)]')} style={phone && kb.h > 0 ? { maxHeight: Math.min(kb.h * 0.94, window.innerHeight * 0.88) } : undefined}>
          <div className={phone ? 'touch-none' : ''} onPointerDown={phone ? dragStart : undefined} onPointerMove={phone ? dragMove : undefined} onPointerUp={phone ? dragEnd : undefined} onPointerCancel={phone ? dragEnd : undefined}>
          {phone && <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border-strong" aria-hidden />}
          <div className="flex items-center gap-2 px-4 pt-2 pb-2">
            <h2 className="flex-1 text-lg font-bold">{title}</h2>
            <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-full hover:bg-surface2">
              <X className="size-5" />
            </button>
          </div>
          </div>
          <div className="flex-1 overflow-y-auto px-4 pb-4">{children}</div>
          {footer && <div data-testid="sheet-footer" className={clsx('sheet-foot border-t border-border', kbOpen ? 'px-4 py-2' : 'p-4 pb-[max(1rem,env(safe-area-inset-bottom))]')}>{footer}</div>}
        </div>
      )}
    </dialog>
  )
}
