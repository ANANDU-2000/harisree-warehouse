/** Keeps assistant conversations on this device so they survive a refresh and can be reopened from History.
 * Stored per user and business for 30 days, at most 30 chats, text and answer cards only: spoken audio and anything still
 * waiting for a Confirm (purchase cards, confirm prompts) are not kept, because their tokens expire and must never be replayed. */
const PREFIX = 'harisree.assistant.chats.v2'
const MAX_MSGS = 60
const MAX_CHATS = 30
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export type ChatSummary = { id: string; title: string; at: number; count: number }
type Stored = { id: string; title: string; at: number; msgs: Record<string, unknown>[] }

const key = (userId: string, bid: string) => `${PREFIX}:${userId}:${bid}`

function keep(m: Record<string, unknown>): Record<string, unknown> | null {
  switch (m.role) {
    case 'user': return { id: m.id, role: 'user', text: m.text }
    case 'bot': return { id: m.id, role: 'bot', text: m.text } // no audio blob
    case 'data': return { id: m.id, role: 'data', tool: m.tool, data: m.data }
    case 'confirm': return m.state === 'done' ? { id: m.id, role: 'bot', text: `Confirmed: ${String(m.summary)}` } : null
    case 'card': return m.dismissed ? { id: m.id, role: 'bot', text: 'Purchase card cancelled. Nothing was saved.' } : null
    default: return null
  }
}

function readAll(userId: string, bid: string): Stored[] {
  try {
    const raw = localStorage.getItem(key(userId, bid))
    if (!raw) return []
    const list = JSON.parse(raw) as Stored[]
    if (!Array.isArray(list)) return []
    return list.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.msgs) && Date.now() - c.at <= MAX_AGE_MS)
  } catch { return [] }
}

function writeAll(userId: string, bid: string, list: Stored[]) {
  try {
    if (list.length === 0) localStorage.removeItem(key(userId, bid))
    else localStorage.setItem(key(userId, bid), JSON.stringify(list))
  } catch { /* storage full or blocked: the chat still works, it just is not remembered */ }
}

export const newChatId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Newest first. */
export function listChats(userId: string, bid: string): ChatSummary[] {
  return readAll(userId, bid).sort((a, b) => b.at - a.at).map((c) => ({ id: c.id, title: c.title, at: c.at, count: c.msgs.length }))
}

export function loadChat<T>(userId: string, bid: string, id: string): T[] {
  return (readAll(userId, bid).find((c) => c.id === id)?.msgs ?? []) as T[]
}

export function latestChatId(userId: string, bid: string): string | null {
  return listChats(userId, bid)[0]?.id ?? null
}

/** Save one chat. A chat with nothing worth keeping is not listed. `touch` false keeps its place in the list (used when only re-opening). */
export function saveChat(userId: string, bid: string, id: string, msgs: Record<string, unknown>[]) {
  const kept = msgs.map(keep).filter((m): m is Record<string, unknown> => m !== null).slice(-MAX_MSGS)
  const others = readAll(userId, bid).filter((c) => c.id !== id)
  if (kept.length === 0) { writeAll(userId, bid, others); return }
  const firstUser = kept.find((m) => m.role === 'user')
  const title = String(firstUser?.text ?? 'New chat').replace(/\s+/g, ' ').trim().slice(0, 48) || 'New chat'
  const prev = readAll(userId, bid).find((c) => c.id === id)
  const same = prev && JSON.stringify(prev.msgs) === JSON.stringify(kept)
  writeAll(userId, bid, [{ id, title, at: same ? prev.at : Date.now(), msgs: kept }, ...others].sort((a, b) => b.at - a.at).slice(0, MAX_CHATS))
}

export function deleteChat(userId: string, bid: string, id: string) {
  writeAll(userId, bid, readAll(userId, bid).filter((c) => c.id !== id))
}
