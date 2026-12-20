/** Ported from source/redesign-v2 flutter_app/lib/features/auth/presentation/login_page.dart. */
import { Eye, EyeOff } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useSession } from '@/auth/session'
import { tokenStore } from '@/auth/tokens'
import { Button, Input, toast, useBreakpoint } from '@/ui'
import { AuthNetworkErrorBanner } from './AuthNetworkErrorBanner'
import { isNetworkError, loginErrorMessage } from './authErrors'

const BUILD_SHA = (import.meta.env.VITE_BUILD_SHA as string | undefined) ?? ''

export default function LoginPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const status = useSession((s) => s.status)
  const expired = useSession((s) => s.expired)
  const restore = useSession((s) => s.restore)
  const signIn = useSession((s) => s.signIn)
  const bp = useBreakpoint()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [obscure, setObscure] = useState(true)
  const [showValidation, setShowValidation] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [networkBanner, setNetworkBanner] = useState(false)
  const [inlineError, setInlineError] = useState<string | null>(null)
  const handledNotice = useRef(false)

  const loading = submitting || status === 'restoring'
  const trimmed = email.trim()
  const formValid = trimmed.includes('@') && trimmed.length >= 5 && password.length >= 6
  const emailError = showValidation && (!trimmed || !trimmed.includes('@')) ? 'Enter a valid email address' : undefined
  const passError = showValidation && password.length < 6 ? 'Password must be at least 6 characters' : undefined

  // ?msg=exists, ?notice=session_expired|owner_only -> one toast.
  useEffect(() => {
    if (handledNotice.current) return
    const msg = params.get('msg')
    const notice = params.get('notice')
    if (msg === 'exists') {
      handledNotice.current = true
      toast.info('This email is already registered. Please sign in below.')
      navigate('/login', { replace: true })
    } else if (notice === 'session_expired') {
      handledNotice.current = true
      toast.info('Session expired. Please sign in again.')
    } else if (notice === 'owner_only') {
      handledNotice.current = true
      toast.info('Accounts are created by your owner. Sign in with the credentials they shared.')
    }
  }, [params, navigate])

  // _tryResumeSession: stored tokens + not expired -> resume; network failure shows the banner.
  useEffect(() => {
    const s = useSession.getState()
    if (s.status === 'unreachable' && !s.expired && tokenStore.refresh()) void restore()
  }, [restore])
  useEffect(() => {
    if (status === 'unreachable' && !expired) setNetworkBanner(true)
  }, [status, expired])

  const clearInline = () => setInlineError(null)

  async function doSignIn() {
    if (submitting) return
    setShowValidation(true)
    setInlineError(null)
    if (!formValid) return
    setSubmitting(true)
    setNetworkBanner(false)
    try {
      await signIn(trimmed, password)
      // RouteGuard sends a signed-in user on /login to the post-auth path.
    } catch (e) {
      if (isNetworkError(e)) setNetworkBanner(true)
      else setInlineError(loginErrorMessage(e))
    } finally {
      setSubmitting(false)
    }
  }

  function onSubmit(ev: FormEvent) {
    ev.preventDefault()
    void doSignIn()
  }

  function retryAfterNetwork() {
    if (loading) return
    setNetworkBanner(false)
    setInlineError(null)
    if (formValid) void doSignIn()
    else setShowValidation(true)
  }

  const mobile = bp === 'phone'
  const form = (
    <form onSubmit={onSubmit} noValidate className="flex flex-col" aria-label="Sign in">
      {mobile && (
        <img src="/scenes/welcome-login.svg" alt="Welcome" className="mx-auto mb-4 h-[200px] w-full object-contain" />
      )}
      <h1 className="text-[28px] leading-tight font-bold text-text">Welcome back</h1>
      <p className="mt-1 mb-6 text-base text-body">Sign in to continue</p>
      {networkBanner && <AuthNetworkErrorBanner onRetry={retryAfterNetwork} />}
      <Input
        label="Email"
        type="email"
        inputMode="email"
        autoComplete="email"
        enterKeyHint="next"
        value={email}
        onChange={(e) => (setEmail(e.target.value), clearInline())}
        error={emailError}
      />
      <div className="h-4" />
      <Input
        label="Password"
        type={obscure ? 'password' : 'text'}
        autoComplete="current-password"
        enterKeyHint="done"
        value={password}
        onChange={(e) => (setPassword(e.target.value), clearInline())}
        error={passError}
        suffix={
          <button
            type="button"
            onClick={() => setObscure((o) => !o)}
            aria-label={obscure ? 'Show password' : 'Hide password'}
            title={obscure ? 'Show password' : 'Hide password'}
            className="grid size-12 place-items-center rounded-full text-muted hover:bg-surface2"
          >
            {obscure ? <Eye size={22} /> : <EyeOff size={22} />}
          </button>
        }
      />
      {inlineError && (
        <p role="alert" className="mt-2 text-base font-medium text-error">
          {inlineError}
        </p>
      )}
      <div className={mobile ? 'h-6' : 'h-3'} />
      <Button type="submit" block loading={loading}>
        Sign In
      </Button>
      <div className="mt-2">
        <button
          type="button"
          disabled={loading}
          onClick={() => navigate('/forgot-password')}
          className="min-h-12 py-3 text-base font-extrabold text-primary disabled:text-disabled"
        >
          Forgot password?
        </button>
      </div>
      <p className={`mb-2 text-base ${mobile ? 'text-muted' : 'text-body'}`}>Contact your manager to reset password</p>
      {BUILD_SHA && <p className="mt-2 text-center text-base text-muted">Build {BUILD_SHA}</p>}
      <p className="mt-2 text-center text-base text-muted">© 2026</p>
    </form>
  )

  if (mobile) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-[#e6f4ee] to-bg px-5 py-6">
        <div className="w-full max-w-[420px] p-6">{form}</div>
      </main>
    )
  }
  const card = (
    <div className="flex min-h-dvh items-center justify-center px-4 py-6">
      <div className="w-full max-w-[420px] rounded-2xl border border-white/85 bg-white/95 p-6 shadow-[0_12px_32px_-12px_rgba(16,40,30,0.18)] desktop:p-8">
        {form}
      </div>
    </div>
  )
  if (bp !== 'desktop') return <main className="bg-gradient-to-b from-[#e6f4ee] to-bg">{card}</main>
  return (
    <main className="grid min-h-dvh grid-cols-2 bg-bg">
      <LoginBrandPanel />
      {card}
    </main>
  )
}

/** _LoginBrandPanel: mint ground, Hari scene, one-line promise (desktop only). */
function LoginBrandPanel() {
  return (
    <section className="flex items-center justify-center bg-primary-soft p-8">
      <div className="flex max-w-[480px] flex-col items-center text-center">
        <img src="/scenes/welcome-login.svg" alt="Hari the rice sack" className="h-[260px]" />
        <p className="mt-6 text-[28px] leading-tight font-bold text-text">
          Know what you ordered.
          <br />
          Know what arrived.
        </p>
        <p className="mt-2 text-base text-body">Purchases, stock and deliveries for New Harisree Agency.</p>
      </div>
    </section>
  )
}
