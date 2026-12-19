import { clsx } from 'clsx'
import { AlertCircle, CheckCircle2, Info } from 'lucide-react'
import { create } from 'zustand'
import { feedback } from '@/lib/feedback'

type Tone = 'success' | 'error' | 'info'
interface ToastAction { label: string; run: () => void }
interface ToastItem {
  id: number
  tone: Tone
  message: string
  action?: ToastAction
}
let seq = 0
const useToasts = create<{ items: ToastItem[]; push: (t: Omit<ToastItem, 'id'>, ms?: number) => void; drop: (id: number) => void }>((set) => ({
  items: [],
  push: (t, ms = 4000) => {
    const id = ++seq
    set((s) => ({ items: [...s.items.slice(-2), { ...t, id }] }))
    setTimeout(() => set((s) => ({ items: s.items.filter((x) => x.id !== id) })), ms)
  },
  drop: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
}))

export const toast = {
  success: (message: string) => { feedback('success'); useToasts.getState().push({ tone: 'success', message }) },
  error: (message: string) => { feedback('error'); useToasts.getState().push({ tone: 'error', message }) },
  info: (message: string) => useToasts.getState().push({ tone: 'info', message }),
  /** SnackBar with an action button (e.g. Undo); stays up for `ms`. */
  action: (message: string, action: ToastAction, ms = 12_000) => useToasts.getState().push({ tone: 'info', message, action }, ms),
}

export function ToastHost() {
  const { items, drop } = useToasts()
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-16 z-[60] flex flex-col items-center gap-2 px-4 tablet:top-auto tablet:bottom-6">
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          className={clsx(
            'toast-in pointer-events-auto flex min-h-12 w-full max-w-md items-center gap-3 rounded-xl px-4 py-2 text-base font-semibold text-white shadow-lg',
            t.tone === 'success' && 'bg-success',
            t.tone === 'error' && 'bg-error',
            t.tone === 'info' && 'bg-primary',
          )}
        >
          {t.tone === 'success' ? <CheckCircle2 className="size-5 shrink-0" aria-hidden /> : t.tone === 'error' ? <AlertCircle className="size-5 shrink-0" aria-hidden /> : <Info className="size-5 shrink-0" aria-hidden />}
          <button type="button" onClick={() => drop(t.id)} className="flex-1 py-1 text-left">{t.message}</button>
          {t.action && (
            <button type="button" onClick={() => { drop(t.id); t.action!.run() }} className="min-h-10 rounded px-2 font-extrabold text-accent uppercase hover:bg-white/10">
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
