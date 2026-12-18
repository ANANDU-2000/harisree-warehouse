/** Ported from source/redesign-v2 flutter_app/lib/features/auth/presentation/forgot_password_page.dart. */
import { CheckCircle2, Info } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { api } from '@/api/client'
import { Button, Input } from '@/ui'
import { AuthCardPage } from './AuthCardPage'
import { AuthNetworkErrorBanner } from './AuthNetworkErrorBanner'
import { isNetworkError, loginErrorMessage } from './authErrors'

const EMAIL_RE = /^[\w.+-]+@[\w.-]+\.\w{2,}$/

export default function ForgotPasswordPage() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [showValidation, setShowValidation] = useState(false)
  const [networkBanner, setNetworkBanner] = useState(false)
  const [inlineError, setInlineError] = useState<string | null>(null)
  const [submittedOk, setSubmittedOk] = useState(false)
  const [devToken, setDevToken] = useState<string | null>(null)

  const s = email.trim()
  const emailError = !showValidation ? undefined : !s ? 'Email is required' : !EMAIL_RE.test(s) ? 'Enter a valid email' : undefined

  async function submit() {
    if (loading) return
    setShowValidation(true)
    setInlineError(null)
    setSubmittedOk(false)
    setDevToken(null)
    if (!EMAIL_RE.test(s)) return
    setLoading(true)
    setNetworkBanner(false)
    try {
      const data = await api<{ dev_reset_token?: string | null }>('/v1/auth/forgot-password', {
        method: 'POST',
        body: { email: s.toLowerCase() },
        anonymous: true,
      })
      setSubmittedOk(true)
      setDevToken(data?.dev_reset_token ? String(data.dev_reset_token) : null)
    } catch (e) {
      if (isNetworkError(e)) setNetworkBanner(true)
      else setInlineError(loginErrorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  function onSubmit(ev: FormEvent) {
    ev.preventDefault()
    if (!s) return setShowValidation(true)
    void submit()
  }

  return (
    <AuthCardPage title="Reset password">
      <form onSubmit={onSubmit} noValidate className="flex flex-col" aria-label="Forgot password">
        <img src="/scenes/error.svg" alt="Forgot password" className="h-40 w-full object-contain" />
        <h2 className="mt-4 text-[28px] leading-tight font-bold text-text">Forgot password?</h2>
        <p className="mt-1 text-base text-body">Enter your email. We record the request.</p>
        <div role="note" className="mt-3 flex items-start gap-3 rounded-lg bg-info-bg p-3">
          <Info className="shrink-0 text-info" aria-hidden />
          <span className="text-base text-text">
            Password reset email is not enabled yet. Ask your business owner to reset your password in Settings → Users.
          </span>
        </div>
        <div className="h-4" />
        {networkBanner && (
          <AuthNetworkErrorBanner
            onRetry={() => {
              setNetworkBanner(false)
              void submit()
            }}
          />
        )}
        <Input
          label="Email"
          type="email"
          inputMode="email"
          autoComplete="email"
          enterKeyHint="done"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={emailError}
        />
        {inlineError && (
          <p role="alert" className="mt-2 text-base text-error">
            {inlineError}
          </p>
        )}
        {submittedOk && (
          <>
            <div role="status" className="mt-3 flex items-start gap-2 text-base leading-snug text-success">
              <CheckCircle2 size={20} className="mt-0.5 shrink-0" aria-hidden />
              <span>Request recorded. Ask your business owner to reset the password in Settings → Users (email reset is not enabled yet).</span>
            </div>
            {devToken && (
              <>
                <p className="mt-3 text-base text-body">
                  Development: use the button below to set a new password (email is not sent yet).
                </p>
                <Button
                  variant="secondary"
                  small
                  className="mt-2"
                  onClick={() => navigate(`/reset-password?token=${encodeURIComponent(devToken)}`)}
                >
                  Set new password (dev)
                </Button>
              </>
            )}
          </>
        )}
        <div className="h-3" />
        <Button type="submit" block loading={loading}>
          Send reset link
        </Button>
        <button
          type="button"
          disabled={loading}
          onClick={() => (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0 ? navigate(-1) : navigate('/login'))}
          className="mt-1 min-h-12 text-base font-extrabold text-primary disabled:text-disabled"
        >
          Back to sign in
        </button>
      </form>
    </AuthCardPage>
  )
}
