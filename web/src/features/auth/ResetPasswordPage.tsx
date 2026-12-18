/** Ported from source/redesign-v2 flutter_app/lib/features/auth/presentation/reset_password_page.dart. */
import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { api, ApiError } from '@/api/client'
import { Button, Input } from '@/ui'
import { AuthCardPage, PasswordToggle } from './AuthCardPage'
import { AuthNetworkErrorBanner } from './AuthNetworkErrorBanner'
import { isNetworkError } from './authErrors'

export default function ResetPasswordPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const token = (params.get('token') ?? '').trim()
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [shown1, setShown1] = useState(false)
  const [shown2, setShown2] = useState(false)
  const [loading, setLoading] = useState(false)
  const [showValidation, setShowValidation] = useState(false)
  const [networkBanner, setNetworkBanner] = useState(false)
  const [inlineError, setInlineError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  if (!token) {
    return (
      <AuthCardPage title="Reset password">
        <div className="flex flex-col">
          <img src="/scenes/error.svg" alt="Invalid link" className="h-40 w-full object-contain" />
          <h2 className="mt-4 text-[28px] leading-tight font-bold text-text">Invalid link</h2>
          <p className="mt-2 text-base text-body">Open the reset link from your email, or request a new one.</p>
          <div className="h-4" />
          <Button block onClick={() => navigate('/forgot-password')}>
            Request reset link
          </Button>
          <button type="button" onClick={() => navigate('/login')} className="min-h-12 text-base font-semibold text-primary">
            Back to sign in
          </button>
        </div>
      </AuthCardPage>
    )
  }

  const formValid = pass.length >= 8 && pass === pass2
  const p1 = !showValidation ? undefined : !pass ? 'Password is required' : pass.length < 8 ? 'Use at least 8 characters' : undefined
  const p2 = !showValidation ? undefined : !pass2 ? 'Confirm your password' : pass !== pass2 ? 'Passwords do not match' : undefined

  async function submit() {
    if (loading) return
    setShowValidation(true)
    setInlineError(null)
    setSuccess(null)
    setNetworkBanner(false)
    if (!formValid) return
    setLoading(true)
    try {
      await api('/v1/auth/reset-password', { method: 'POST', body: { token, new_password: pass }, anonymous: true })
      setSuccess('Password updated. You can sign in now.')
    } catch (e) {
      if (isNetworkError(e)) setNetworkBanner(true)
      else if (e instanceof ApiError) setInlineError(typeof e.detail === 'string' ? e.detail : 'Could not reset password.')
      else setInlineError('Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  function onSubmit(ev: FormEvent) {
    ev.preventDefault()
    if (success) return
    if (formValid) void submit()
    else setShowValidation(true)
  }

  return (
    <AuthCardPage title="New password">
      <form onSubmit={onSubmit} noValidate className="flex flex-col" aria-label="Set a new password">
        <img src="/scenes/welcome-login.svg" alt="New password" className="h-40 w-full object-contain" />
        <h2 className="mt-4 text-[28px] leading-tight font-bold text-text">Set a new password</h2>
        <p className="mt-1 mb-3 text-base text-body">Use at least 8 characters.</p>
        {networkBanner && (
          <AuthNetworkErrorBanner
            onRetry={() => {
              setNetworkBanner(false)
              void submit()
            }}
          />
        )}
        <Input
          label="New password"
          type={shown1 ? 'text' : 'password'}
          autoComplete="new-password"
          enterKeyHint="next"
          value={pass}
          onChange={(e) => setPass(e.target.value)}
          error={p1}
          suffix={<PasswordToggle shown={shown1} onToggle={() => setShown1((v) => !v)} />}
        />
        <div className="h-3" />
        <Input
          label="Confirm password"
          type={shown2 ? 'text' : 'password'}
          autoComplete="new-password"
          enterKeyHint="done"
          value={pass2}
          onChange={(e) => setPass2(e.target.value)}
          error={p2}
          suffix={<PasswordToggle shown={shown2} onToggle={() => setShown2((v) => !v)} />}
        />
        {inlineError && (
          <p role="alert" className="mt-2 text-base text-error">
            {inlineError}
          </p>
        )}
        {success && (
          <p role="status" className="mt-3 text-base text-success">
            {success}
          </p>
        )}
        <div className="h-3" />
        {success ? (
          <Button block onClick={() => navigate('/login')}>
            Go to sign in
          </Button>
        ) : (
          <Button type="submit" block loading={loading}>
            Update password
          </Button>
        )}
      </form>
    </AuthCardPage>
  )
}
