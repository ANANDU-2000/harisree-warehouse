/** Offline queue for physical counts (stock_offline_sync.dart recordPhysicalStockCount). The idempotency key makes a replay safe. */
import { recordPhysicalCount } from './stockUpdate'

export interface QueuedCount { bid: string; itemId: string; qty: number; note: string; key: string }
const KEY = 'hx.countQueue'

export const readQueue = (): QueuedCount[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as QueuedCount[] } catch { return [] } }
const write = (q: QueuedCount[]) => { try { localStorage.setItem(KEY, JSON.stringify(q)) } catch { /* storage full */ } }

export function enqueueCount(c: QueuedCount) {
  const q = readQueue().filter((x) => x.key !== c.key)
  q.push(c)
  write(q)
}

let flushing = false
/** Replays queued counts in order. Stops at the first transport failure; drops entries the server rejects (4xx other than auth). Returns how many synced. */
export async function flushCounts(): Promise<number> {
  if (flushing) return 0
  flushing = true
  let done = 0
  try {
    for (const c of readQueue()) {
      try {
        await recordPhysicalCount(c.bid, c.itemId, c.qty, c.note, c.key)
        write(readQueue().filter((x) => x.key !== c.key)); done++
      } catch (e) {
        const status = (e as { status?: number }).status
        if (!status || status < 400 || status >= 500 || [401, 408, 429].includes(status)) break // still offline (0), not signed in, busy or server down: keep for later
        write(readQueue().filter((x) => x.key !== c.key)) // permanent rejection: do not retry forever
      }
    }
  } finally { flushing = false }
  return done
}
