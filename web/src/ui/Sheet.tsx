import { clsx } from 'clsx'
import { X } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { useBreakpoint } from './useBreakpoint'

/**
 * One sheet for the whole app (replaces Flutter showHexaBottomSheet):
 * bottom sheet on phones, right side panel on tablet/desktop. Built on <dialog> for focus trap + Esc.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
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
        'm-0 max-h-none max-w-none bg-card p-0 backdrop:bg-black/40',
        phone ? 'top-auto bottom-0 w-full rounded-t-xl' : 'top-0 right-0 left-auto h-full w-[min(640px,100vw)]',
      )}
    >
      {open && (
        <div className={clsx('flex flex-col', phone ? 'max-h-[90dvh]' : 'h-full')}>
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <h2 className="flex-1 text-lg font-semibold">{title}</h2>
            <button type="button" onClick={onClose} aria-label="Close" className="grid size-12 place-items-center rounded-md hover:bg-bg">
              <X className="size-5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4">{children}</div>
          {footer && <div className="border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
        </div>
      )}
    </dialog>
  )
}
