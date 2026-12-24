/** The assistant's words, laid out: short paragraphs, real lists, and the important parts found by themselves.
 * Money is blue, a problem red or amber, a good result green; names and quantities are bold. Colour is never the only sign: the words say it too. */
import type { ReactNode } from 'react'

const UNIT = '(?:bags?|boxes|box|tins?|pieces?|pcs|kg|days?|items?|bills?|purchases?|deliveries|delivery|ബാഗ്|ബോക്സ്|ടിൻ|കിലോ|ദിവസം|ഐറ്റം|എണ്ണം|പർച്ചേസ്|ലോഡ്|ബില്ല്)'
const MONEY = '₹\\s?\\d[\\d,]*(?:\\.\\d+)?|\\d[\\d,]*(?:\\.\\d+)? രൂപ(?:യ്ക്ക്)?'
const COUNT = `\\d[\\d,]*(?:\\.\\d+)?(?:%| ${UNIT}(?![\\p{L}\\p{M}]))?`
const BAD = '\\b(?:completely out|out of stock|none left|not received|damaged|missing|overdue)\\b|(?:തീർന്നു|തീർന്നത്|കാണാനില്ല|കേടായ)'
const WARN = '\\b(?:is low|are low|running low|not counted|not checked|waiting|short)\\b|(?:കുറവാണ്|വരാനുണ്ട്|എണ്ണിയിട്ടില്ല)'
const GOOD = '\\b(?:nothing is low|everything has been received|saved|all counted)\\b|(?:ഒന്നും കുറവില്ല|എല്ലാം കിട്ടി|സേവ് ചെയ്തു)'
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

type Look = 'money' | 'bad' | 'warn' | 'good' | 'bold'
const LOOK: Record<Look, string> = { money: 'text-primary', bad: 'text-error', warn: 'text-warning', good: 'text-success', bold: 'text-text' }

/** Splits one line into plain and important pieces. */
export function pieces(text: string, names: string[] = []): { t: string; look?: Look }[] {
  const who = names.filter((n) => n.length > 1).sort((a, b) => b.length - a.length).map(esc).join('|')
  const re = new RegExp(`(?<said>\\*\\*[^*\\n]+\\*\\*)${who ? `|(?<name>${who})` : ''}|(?<good>${GOOD})|(?<bad>${BAD})|(?<warn>${WARN})|(?<money>${MONEY})|(?<count>(?<![\\p{L}\\p{M}\\d/-])${COUNT})`, 'giu')
  const out: { t: string; look?: Look }[] = []
  let at = 0
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push({ t: text.slice(at, m.index) })
    const g = m.groups!
    out.push({ t: g.said ? m[0].slice(2, -2) : m[0], look: g.good ? 'good' : g.bad ? 'bad' : g.warn ? 'warn' : g.money ? 'money' : 'bold' })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ t: text.slice(at) })
  return out
}

export const Marked = ({ text, names }: { text: string; names?: string[] }) => <>{pieces(text, names).map((p, i) => (p.look ? <b key={i} data-look={p.look} className={`font-bold ${LOOK[p.look]}`}>{p.t}</b> : p.t))}</>

const ITEM = /^\s*(?:[-•*]|(\d+)[.)])\s+(.+)$/
/** Lines that start with a dash or a number become a list; a line ending in ":" or starting with # is a small heading. */
export function Rich({ text, names }: { text: string; names?: string[] }) {
  const out: ReactNode[] = []
  let list: { n: boolean; rows: string[] } | null = null
  const close = () => {
    if (!list) return
    const { n, rows } = list, L = n ? 'ol' : 'ul'
    out.push(<L key={out.length} className={`grid gap-1.5 pl-6 marker:font-semibold marker:text-primary ${n ? 'list-decimal' : 'list-disc'}`}>{rows.map((r, i) => <li key={i} className="pl-1"><Marked text={r} names={names} /></li>)}</L>)
    list = null
  }
  for (const line of text.split('\n')) {
    const m = ITEM.exec(line)
    if (m) {
      if (list && list.n !== !!m[1]) close()
      list ??= { n: !!m[1], rows: [] }
      list.rows.push(m[2]!)
      continue
    }
    close()
    if (!line.trim()) continue
    const head = /^#+\s+(.+)$/.exec(line)?.[1] ?? (/^[^.?!]{2,48}:$/.test(line.trim()) ? line.trim().slice(0, -1) : null)
    out.push(head ? <h3 key={out.length} className="pt-1 text-base font-bold text-text">{head.replace(/\*\*/g, '')}</h3> : <p key={out.length}><Marked text={line.trim()} names={names} /></p>)
  }
  close()
  return <div data-testid="answer" className="grid min-w-0 gap-2.5 text-[17px] leading-7 break-words text-text">{out}</div>
}
