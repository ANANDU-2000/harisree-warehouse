/** hexa_api_users.dart ports. */
import { useQuery } from '@tanstack/react-query'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'

export type Obj = Record<string, unknown>
export const usersKey = (b: string) => ['users', b] as const
export const useUsers = (includeInactive = true) => {
  const bid = useBusinessId()
  return useQuery({ queryKey: [...usersKey(bid), 'list', includeInactive], enabled: !!bid, queryFn: ({ signal }) => api<Obj[]>(bizPath(bid, '/users'), { signal, query: { include_inactive: includeInactive ? 'true' : undefined } }) })
}
export const createUser = (bid: string, body: Obj) => api<Obj>(bizPath(bid, '/users'), { method: 'POST', body })
export const patchUser = (bid: string, id: string, body: Obj) => api<Obj>(bizPath(bid, `/users/${id}`), { method: 'PATCH', body })
export const deleteUser = (bid: string, id: string) => api<void>(bizPath(bid, `/users/${id}`), { method: 'DELETE' })
export const bulkUsers = (bid: string, userIds: string[], action: string) => api<Obj>(bizPath(bid, '/users/bulk'), { method: 'POST', body: { user_ids: userIds, action } })
export const resetPassword = (bid: string, id: string) => api<Obj>(bizPath(bid, `/users/${id}/reset-password`), { method: 'POST' })

export const validateUserForm = (f: { name: string; email: string; phone: string; role: string; password: string }) => {
  const e: Record<string, string> = {}
  if (!f.name.trim()) e.name = 'Full name is required'
  const em = f.email.trim()
  if (!em) e.email = 'Email is required'
  else if (em.length < 5 || !em.includes('@')) e.email = 'Enter a valid email address'
  const ph = f.phone.trim()
  if (!ph) e.phone = 'Phone number is required'
  else if (ph.length < 6) e.phone = 'Enter a valid phone number'
  if (f.role === 'staff' && f.password.trim().length < 8) e.password = 'Staff accounts require a password of at least 8 characters'
  return e
}
