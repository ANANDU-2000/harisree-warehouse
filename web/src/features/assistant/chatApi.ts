/** Server copy of the assistant chats (private to the signed-in user). The device copy in chatStore keeps working if any call fails. */
import { api, bizPath } from '@/api/client'

export type ServerChat = { id: string; title: string; updated_at: string; count: number }

export const fetchChats = (bid: string) => api<ServerChat[]>(bizPath(bid, '/agent/chats'))
export const fetchChat = (bid: string, id: string) => api<{ id: string; title: string; messages: Record<string, unknown>[] }>(bizPath(bid, `/agent/chats/${id}`))
export const putChat = (bid: string, id: string, body: { title: string; messages: Record<string, unknown>[] }) =>
  api<{ id: string }>(bizPath(bid, `/agent/chats/${id}`), { method: 'PUT', body })
export const removeServerChat = (bid: string, id: string) => api<void>(bizPath(bid, `/agent/chats/${id}`), { method: 'DELETE' })
