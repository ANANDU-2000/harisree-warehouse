/** Ported from source/redesign-v2 flutter_app/lib/features/splash/presentation/splash_page.dart. */
import { AlertCircle, RefreshCw } from '@/ui/icons'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { useSession } from '@/auth/session'
import { tokenStore } from '@/auth/tokens'
import { Button } from '@/ui'

const APP_NAME = 'Harisree Warehouse'
const APP_TAGLINE = 'Stock · Purchase · Delivery'

export default function SplashPage() {
  const navigate = useNavigate()
  const status = useSession((s) => s.status)
  const expired = useSession((s) => s.expired)
  const restore = useSession((s) => s.restore)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  // Cold server: one automatic retry after 10 s (state, not a ref, so StrictMode re-runs stay correct).
  const [warmup, setWarmup] = useState<'none' | 'waiting' | 'done'>('none')

  useEffect(() => {
    if (status === 'restoring') return setBusy(true)
    if (status === 'signedIn') return // RouteGuard redirects to the post-auth path.
    if (status === 'unreachable') {
      if (warmup === 'none') return setWarmup('waiting')
      if (warmup === 'waiting') return
      if (tokenStore.refresh()) {
        setBusy(false)
        setError("We couldn't refresh your session. Check your connection and tap Retry.")
        return
      }
      return void navigate('/login', { replace: true })
    }
    // signedOut
    navigate(expired ? '/login?notice=session_expired' : '/login', { replace: true })
  }, [status, expired, warmup, navigate])

  useEffect(() => {
    if (warmup !== 'waiting') return
    setBusy(true)
    setError('Still connecting. Retrying in 10 seconds…')
    const t = setTimeout(() => {
      setWarmup('done')
      void restore()
    }, 10_000)
    return () => clearTimeout(t)
  }, [warmup, restore])

  // Then keep trying quietly, so the app opens by itself when the server is back.
  useEffect(() => {
    if (busy || !error || status !== 'unreachable') return
    const t = setTimeout(() => void restore(), 5_000)
    return () => clearTimeout(t)
  }, [busy, error, status, restore])

  const retry = () => {
    setError(null)
    void restore()
  }

  return (
    <main className="auth-brand relative flex min-h-dvh items-center justify-center overflow-hidden bg-primary px-6">
      <img src="/brand/warehouse.webp" alt="" aria-hidden className="absolute inset-0 size-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-t from-primary-pressed via-primary/85 to-primary/60" />
      <div className="relative flex w-full max-w-[420px] animate-[fade_0.8s_ease-out] flex-col items-center text-center text-white">
        <img src="/brand/logo.webp" alt="Loading" className="size-28 rounded-full ring-4 ring-accent" />
        <h1 className="mt-5 text-2xl font-bold">{APP_NAME}</h1>
        <p className="mt-1 text-base text-white/85">{error ? APP_TAGLINE : `${APP_TAGLINE} · loading your workspace`}</p>
        <div className="h-6" />
        {busy && (
          <span
            role="progressbar"
            aria-label="Loading"
            className="size-6 animate-spin rounded-full border-[2.5px] border-white border-t-transparent"
          />
        )}
        {error && (
          <>
            <div role="alert" className="mt-2 flex w-full items-center gap-3 rounded-lg bg-error-bg p-3 text-left">
              <AlertCircle className="shrink-0 text-error" aria-hidden />
              <span className="text-base text-text">{error}</span>
            </div>
            <div className="h-4" />
            <Button variant="secondary" icon={<RefreshCw size={20} />} loading={busy} onClick={retry}>
              Retry
            </Button>
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="mt-2 min-h-12 px-3 text-base font-extrabold text-white underline"
            >
              Use another account
            </button>
          </>
        )}
      </div>
      <p className="absolute inset-x-0 bottom-[calc(24px+env(safe-area-inset-bottom))] text-center text-base text-white/75">
        {APP_NAME} v1.0
      </p>
    </main>
  )
}
