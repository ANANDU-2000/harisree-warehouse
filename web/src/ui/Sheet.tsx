import { clsx } from 'clsx'
import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { useBreakpoint } from './useBreakpoint'

/**
 * One sheet for the whole app (replaces Flutter showHexaBottomSheet):
 * slide-up bottom sheet on phones, centered dialog on tablet/desktop (`size` md 520px / lg 720px).
 * Built on <dialog> for focus trap + Esc. Footer stays pinned so the main action is always visible.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  size?: 'md' | 'lg'
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const bp = useBreakpoint()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  const phone = bp === 'phone'
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={title}
      className={clsx(
        'max-h-none max-w-none bg-card p-0 text-text backdrop:bg-black/40 backdrop:backdrop-blur-[2px]',
        phone
          ? 'sheet-phone m-0 top-auto bottom-0 w-full rounded-t-2xl'
          : clsx('sheet-desk m-auto rounded-2xl shadow-2xl', size === 'lg' ? 'w-[min(720px,calc(100vw-2rem))]' : 'w-[min(520px,calc(100vw-2rem))]'),
      )}
    >
      {open && (
        <div className={clsx('flex flex-col', phone ? 'max-h-[88dvh]' : 'max-h-[min(86dvh,820px)]')}>
          {phone && <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border-strong" aria-hidden />}
          <div className="flex items-center gap-2 px-4 pt-2 pb-2">
            <h2 className="flex-1 text-lg font-bold">{title}</h2>
            <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-full hover:bg-surface2">
              <X className="size-5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-4 pb-4">{children}</div>
          {footer && <div className="border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
        </div>
      )}
    </dialog>
  )
}
