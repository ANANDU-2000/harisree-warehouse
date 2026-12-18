import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { Button } from './Button'

interface ConfirmRequest {
  title: string
  message?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  resolve: (ok: boolean) => void
}
const useConfirmStore = create<{ req: ConfirmRequest | null; set: (r: ConfirmRequest | null) => void }>((set) => ({
  req: null,
  set: (req) => set({ req }),
}))

/** await confirm({...}) — every irreversible action (delete, cancel, restore) goes through this. */
export function confirm(opts: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => useConfirmStore.getState().set({ ...opts, resolve }))
}

export function ConfirmHost() {
  const { req, set } = useConfirmStore()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (req && !ref.current?.open) ref.current?.showModal()
  }, [req])
  const done = (ok: boolean) => {
    req?.resolve(ok)
    ref.current?.close()
    set(null)
  }
  return (
    <dialog ref={ref} onCancel={() => done(false)} className="m-auto w-[min(420px,92vw)] rounded-lg bg-card p-0 backdrop:bg-black/40">
      {req && (
        <div className="flex flex-col gap-4 p-5">
          <h2 className="text-lg font-semibold">{req.title}</h2>
          {req.message && <p className="text-body">{req.message}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => done(false)}>
              {req.cancelLabel ?? 'Cancel'}
            </Button>
            <Button variant={req.danger ? 'danger' : 'primary'} onClick={() => done(true)}>
              {req.confirmLabel ?? 'Confirm'}
            </Button>
          </div>
        </div>
      )}
    </dialog>
  )
}
