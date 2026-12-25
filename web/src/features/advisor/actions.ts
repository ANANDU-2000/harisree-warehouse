/** The last things the person did, for "why did it not save?" and "what did I change?".
 * Only in this phone's memory, 10 minutes long. Never saved, never shown to anybody. No passwords, phone numbers or keys, and no money for staff. */
import { onWriteResult } from '@/api/client'
import { useSession } from '@/auth/session'
import { useWizardDraft } from '@/features/purchase/wizard/store'
import type { PurchaseDraft } from '@/features/purchase/domain/purchaseDraft'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { isStaffRole } from '@/auth/permissions'
import { clean } from './screenFacts'

const KEEP = 10, FOR_MS = 10 * 60_000
let list: { text: string; at: number }[] = []
export function note(text: string) {
  const t = clean(text).slice(0, 180)
  if (t && list.at(-1)?.text !== t) list = [...list, { text: t, at: Date.now() }].slice(-KEEP)
}
/** Oldest first. */
export const did = () => list.filter((x) => Date.now() - x.at < FOR_MS).map((x) => x.text)
export const forget = () => { list = [] }

/** What a write to the server was, in plain words. Anything not listed is not noted. */
const WRITES: [RegExp, string][] = [
  [/\/trade-purchases$/, 'save the purchase'], [/\/trade-purchases\/[^/]+\/(receive|deliver|commit|verify)/, 'receive the goods'], [/\/trade-purchases\/[^/]+\/(payment|mark-paid|pay)/, 'save the payment'],
  [/\/trade-purchases\/[^/]+$/, 'change the bill'], [/\/physical-count$/, 'save the count'], [/\/stock\/[^/]+$/, 'change System stock'],
  [/\/catalog-items$/, 'add the item'], [/\/catalog-items\/[^/]+$/, 'change the item'], [/\/suppliers$/, 'add the supplier'], [/\/suppliers\/[^/]+$/, 'change the supplier'],
  [/\/brokers$/, 'add the broker'], [/\/brokers\/[^/]+$/, 'change the broker'], [/\/damage/, 'save the damage report'],
]
onWriteResult((method, path, error) => {
  const what = WRITES.find(([re]) => re.test(path.split('?')[0]!))?.[1]
  if (!what) return
  const did = method === 'DELETE' ? what.replace(/^\w+/, 'delete') : what
  note(error ? `Tried to ${did}. It was not saved: ${friendlyApiError(error)}` : `${did[0]!.toUpperCase()}${did.slice(1)}: done`)
})

type Line = PurchaseDraft['lines'][number]
/** What changed on the purchase form between two moments, in words. */
export function changes(was: PurchaseDraft, now: PurchaseDraft, money: boolean): string[] {
  const out: string[] = []
  if (was.supplierId !== now.supplierId) out.push(now.supplierName ? `Chose supplier ${now.supplierName}` : 'Took the supplier off the purchase')
  if (was.brokerId !== now.brokerId) out.push(now.brokerName ? `Chose broker ${now.brokerName}` : 'Took the broker off the purchase')
  const key = (l: Line) => l.catalogItemId || l.itemName
  const left = [...was.lines]
  for (const l of now.lines) {
    const at = left.findIndex((x) => key(x) === key(l))
    if (at < 0) { out.push(`Added ${l.itemName}, ${l.qty} ${l.unit}`); continue }
    const b = left.splice(at, 1)[0]!
    if (b.qty !== l.qty || b.unit !== l.unit) out.push(`Changed the quantity of ${l.itemName} from ${b.qty} ${b.unit} to ${l.qty} ${l.unit}`)
    if (money && b.landingCost !== l.landingCost) out.push(`Changed the purchase rate of ${l.itemName} from ₹${b.landingCost} to ₹${l.landingCost}`)
    if (money && (b.sellingPrice ?? 0) !== (l.sellingPrice ?? 0)) out.push(`Changed the selling rate of ${l.itemName} from ${b.sellingPrice ? `₹${b.sellingPrice}` : 'nothing'} to ${l.sellingPrice ? `₹${l.sellingPrice}` : 'nothing'}`)
  }
  for (const l of left) out.push(`Took ${l.itemName} off the purchase`)
  return out
}
const empty = (d: PurchaseDraft) => !d.supplierId && !d.brokerId && !d.lines.length
const staff = () => { const s = useSession.getState(); return !s.business || isStaffRole(s.business.role, s.profile?.is_super_admin) }
let before = useWizardDraft.getState().draft
let timer: ReturnType<typeof setTimeout> | undefined
useWizardDraft.subscribe(({ draft }) => {
  clearTimeout(timer)
  if (empty(draft)) { before = draft; return } // saved or cleared: not a change by hand
  timer = setTimeout(() => { changes(before, draft, !staff()).forEach(note); before = draft }, 700)
})
