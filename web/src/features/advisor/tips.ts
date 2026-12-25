/** Which advice was closed today, and whether advice is wanted at all. */
export interface Tip { key: string; text: string; label?: string; to?: string }
const CLOSED = 'hx.tips.closed', OFF = 'hx.tips.off'
const today = () => new Date().toLocaleDateString('en-CA')
export const closedTips = (): string[] => { try { const v = JSON.parse(localStorage.getItem(CLOSED) ?? '{}') as { day?: string; keys?: string[] }; return v.day === today() ? v.keys ?? [] : [] } catch { return [] } }
/** Closed for the rest of the day. */
export function closeTipKey(key: string): string[] {
  const keys = [...new Set([...closedTips(), key])].slice(-60)
  try { localStorage.setItem(CLOSED, JSON.stringify({ day: today(), keys })) } catch { /* private mode */ }
  return keys
}
export const tipsOn = () => { try { return localStorage.getItem(OFF) !== '1' } catch { return true } }
export const setTipsOn = (on: boolean) => localStorage.setItem(OFF, on ? '0' : '1')
