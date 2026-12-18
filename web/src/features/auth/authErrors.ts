/** Ported from redesign-v2 login_page.dart _signIn catch blocks + core/auth/auth_error_messages.dart (login context). */
import { ApiError } from '@/api/client'
import { NoWorkspaceError } from '@/auth/session'

export const isNetworkError = (e: unknown) => e instanceof ApiError && e.status === 0

export function loginErrorMessage(e: unknown): string {
  if (e instanceof NoWorkspaceError) return e.message
  if (!(e instanceof ApiError)) return 'Something went wrong. Please try again.'
  const sc = e.status
  if (sc === 401) return 'Invalid email or password. Try again.'
  if (sc === 403) {
    const msg = (typeof e.detail === 'string' ? e.detail : e.message).toLowerCase()
    if (msg.includes('blocked')) return 'This account is blocked. Contact your owner.'
    if (msg.includes('inactive')) return 'This account is inactive.'
    return 'Sign-in not allowed for this account.'
  }
  if (sc === 422)
    return 'Use your full login email (e.g. 1234567890@staff.harisree.local) and password from the owner.'
  if (sc === 400) return 'Something was not right with that sign-in. Try again.'
  if (sc === 409) return 'That email or username is already taken.'
  if (sc === 503) return 'Sign-in is temporarily unavailable. Try again in a moment.'
  if (sc >= 500) return 'Something went wrong on our side. Please try again in a moment.'
  return 'Something went wrong. Please try again.'
}
