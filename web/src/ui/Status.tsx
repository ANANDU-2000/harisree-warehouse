import { useIsFetching, useIsMutating } from '@tanstack/react-query'
import { clsx } from 'clsx'
import { Check, CloudOff, Loader2, WifiOff } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

const subscribe = (cb: () => void) => {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb) }
}
/** Live browser connectivity. */
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true)

/** Thin bar under the header while anything is loading or saving. Appears after 250 ms so quick loads never flash. */
export function TopProgress() {
  const busy = useIsFetching() + useIsMutating() > 0
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (!busy) { setShow(false); return }
    const t = setTimeout(() => setShow(true), 250)
    return () => clearTimeout(t)
  }, [busy])
  if (!show) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-0.5 overflow-hidden bg-primary-soft2" role="progressbar" aria-label="Loading">
      <div className="h-full w-1/3 bg-primary" style={{ animation: 'bar-run 1s ease-in-out infinite' }} />
    </div>
  )
}

/** Header chip: Offline / Saving… / Saved. Hidden while everything is idle, so it only speaks when it matters. */
export function SyncChip() {
  const online = useOnline()
  const saving = useIsMutating() > 0
  const was = useRef(false)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    if (saving) { was.current = true; return }
    if (was.current) {
      was.current = false
      setSaved(true)
      const t = setTimeout(() => setSaved(false), 2200)
      return () => clearTimeout(t)
    }
  }, [saving])
  if (!online) return <Chip tone="warn" icon={<CloudOff className="size-4" />}>Offline</Chip>
  if (saving) return <Chip tone="info" icon={<Loader2 className="size-4 animate-spin" />}>Saving…</Chip>
  if (saved) return <Chip tone="ok" icon={<Check className="size-4" />}>Saved</Chip>
  return null
}

function Chip({ tone, icon, children }: { tone: 'ok' | 'warn' | 'info'; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <span role="status" className={clsx('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-sm font-bold',
      tone === 'ok' && 'bg-success-bg text-success', tone === 'warn' && 'bg-warning-bg text-warning', tone === 'info' && 'bg-info-bg text-info')}>
      {icon}{children}
    </span>
  )
}

/** Full-width notice under the header when the device has no connection. */
export function OfflineBanner() {
  if (useOnline()) return null
  return (
    <div role="alert" className="flex items-center gap-2 bg-warning-bg px-4 py-2 text-sm font-semibold text-warning">
      <WifiOff className="size-4 shrink-0" /> You are offline. Changes can’t be saved until the connection is back.
    </div>
  )
}

/** Animated success tick (CSS draw; static when reduced motion is on). */
export function SuccessTick({ size = 72 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 72 72" fill="none" aria-hidden className="tick-circle mx-auto">
      <circle cx="36" cy="36" r="34" className="fill-success-bg stroke-success" strokeWidth="3" />
      <path d="M22 37l10 10 18-21" className="tick-path stroke-success" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** "New version ready" bar: shown when a new service worker takes over while the page is open. */
export function UpdateBanner() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return
    const on = () => setReady(true)
    navigator.serviceWorker.addEventListener('controllerchange', on)
    return () => navigator.serviceWorker.removeEventListener('controllerchange', on)
  }, [])
  if (!ready) return null
  return (
    <div role="status" className="flex items-center gap-3 bg-primary px-4 py-2 text-sm font-semibold text-white" data-testid="update-banner">
      <span className="flex-1">A new version is ready.</span>
      <button type="button" onClick={() => window.location.reload()} className="min-h-9 rounded-full bg-white px-4 font-bold text-primary">Refresh</button>
    </div>
  )
}
