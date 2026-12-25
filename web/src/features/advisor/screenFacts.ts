/** What the person sees right now, for the assistant: "this one", "why is it red", "what do I do here".
 * Only what is visible on the page. Passwords, phone numbers, mail addresses and long codes never leave the phone. */
import { did } from './actions'
import { draftNow } from '@/features/purchase/wizard/store'

export interface Screen { page: string; route: string; facts?: string[]; form?: Record<string, unknown>; /** the last things the person did */ did?: string[] }

const PRIVATE_PAGE = /^\/settings\/(users|business|backup)/ // people, tax numbers and backups: the name of the page is enough
const TYPES = new Set(['text', 'search', 'number', 'date', 'checkbox', 'radio'])
const PRIVATE_FIELD = /pass|pin\b|otp|phone|mobile|whatsapp|mail|gst|pan\b|account|ifsc|upi|key|token|secret/i
const CELL: Record<string, string> = { system: 'System', hand: 'Physical', diff: 'Difference', plan: 'Pending or to order' }
const LINE = 'li,tr,[role=row],[data-testid$="-row"]'
const ROW = `${LINE},h1,h2,h3,h4,p,dl>div,[role=alert],[role=status],button,a`

export const clean = (t: string) => t
  .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '')
  .replace(/\b(?:\d{2})?[A-Z]{5}\d{4}[A-Z](?:\w{3})?\b/g, '') // GST and PAN
  .replace(/\+?\d(?:[ -]?\d){9,}/g, (n) => (/^\d{4}-\d\d-\d\d/.test(n) ? n : '')) // phone, account and bar code numbers, not dates
  .replace(/\s+/g, ' ').trim()

function visible(el: Element, root: Element) {
  const r = el.getBoundingClientRect()
  if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) return false
  if (!r.width && !r.height) return false
  return !el.closest('[hidden],[aria-hidden=true],[inert],[data-private]') || !root.contains(el.closest('[hidden],[aria-hidden=true],[inert],[data-private]'))
}
/** The dialog on top, if one is open; otherwise the page. */
const view = () => [...document.querySelectorAll('[role=dialog]:not([data-testid=live-panel])')].at(-1) ?? document.querySelector('main main') ?? document.querySelector('main')

function fields(root: Element): string[] {
  const out: string[] = []
  for (const f of root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input,select,textarea')) {
    if (f instanceof HTMLInputElement && !TYPES.has(f.type)) continue
    const label = clean(f.labels?.[0]?.textContent || f.getAttribute('aria-label') || f.getAttribute('placeholder') || '')
    if (!label || PRIVATE_FIELD.test(`${label} ${f.name} ${f.autocomplete}`) || !visible(f, root)) continue
    const on = f instanceof HTMLInputElement && (f.type === 'checkbox' || f.type === 'radio')
    const value = on ? ((f as HTMLInputElement).checked ? 'yes' : '') : clean(f instanceof HTMLSelectElement ? f.selectedOptions[0]?.textContent ?? '' : f.value)
    if (value) out.push(`${label}: ${value}`)
    else if (f.required) out.push(`${label}: empty`)
  }
  return out
}

/** The words on the screen, one line for each row, in the order they are seen. */
function rows(root: Element): string[] {
  const groups = new Map<Element, string[]>()
  const controls = new Set<Element>()
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const seen = new Map<Element, boolean>()
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = clean(n.textContent ?? ''), box = n.parentElement
    if (!/[\p{L}\d—–]/u.test(t) || !box || box.closest('script,style,label,option,textarea')) continue
    let row: Element = box.closest(ROW) ?? box.parentElement ?? box
    const outer = row.closest(LINE)
    if (outer && root.contains(outer)) row = outer
    if (!root.contains(row)) row = box
    if (!seen.has(row)) seen.set(row, visible(row, root))
    if (!seen.get(row) || box.closest('[aria-hidden=true],[hidden],[data-private]')) continue
    const list = groups.get(row) ?? []
    const cell = box.closest('[data-testid^=stock-cell-]')?.getAttribute('data-testid')?.slice(11)
    if (cell && !list.some((x) => x.startsWith(CELL[cell] ?? '-'))) list.push(CELL[cell] ?? cell)
    list.push(box.closest('[class*="text-error"],[class*="bg-error"],[class*="text-danger"]') ? `${t} (in red)` : t)
    groups.set(row, list)
    if (row.matches('button,a')) controls.add(row)
  }
  // What is said comes first, buttons last: only a few lines are sent
  return [...new Set([...groups].sort((a, b) => Number(controls.has(a[0])) - Number(controls.has(b[0]))).map(([, l]) => l.join(' · ').slice(0, 200)))].filter((t) => /[\p{L}\d]/u.test(t))
}

/** `full` = with everything on the screen. Without it: only the page's name, its address and the open purchase form. */
export function screenNow(path = location.pathname, full = false): Screen {
  const root = view()
  const title = (root?.matches('[role=dialog]') ? root.getAttribute('aria-label') ?? '' : '') || document.querySelector('main h1')?.textContent || document.title
  const s: Screen = { page: clean(title).slice(0, 120), route: path.slice(0, 200) }
  if (path.startsWith('/purchase/new')) {
    const d = draftNow()
    s.form = { supplier: d.supplierName, items: d.lines.slice(0, 12).map((l) => ({ item: l.itemName, qty: l.qty, unit: l.unit })) }
  }
  if (full && did().length) s.did = did()
  if (!full || !root || PRIVATE_PAGE.test(path)) return s
  const chosen = [...root.querySelectorAll('[aria-pressed=true],[aria-selected=true]')].filter((e) => visible(e, root)).map((e) => clean(e.textContent || e.getAttribute('aria-label') || '')).filter(Boolean)
  s.facts = [...(chosen.length ? [`Chosen: ${chosen.slice(0, 8).join(', ')}`] : []), ...fields(root).slice(0, 8), ...rows(root)].map((f) => f.slice(0, 200)).slice(0, 20)
  return s
}

/** The page before the assistant's own page: a typed "this item" means that one. */
let before: { screen: Screen; at: number } | null = null
export function rememberScreen(path: string) { if (path !== '/assistant') before = { screen: screenNow(path, true), at: Date.now() } }
export const screenBefore = () => (before && Date.now() - before.at < 10 * 60_000 ? before.screen : undefined)
