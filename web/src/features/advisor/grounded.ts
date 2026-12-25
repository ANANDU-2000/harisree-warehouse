/** The truth check of the live voice: a figure may only be heard when it stands in a database result of this talk.
 * The same rules as `backend/app/services/grounding.py`. Both must pass `backend/tests/grounding_cases.json`: change them together. */

type Atom = ['add' | 'x' | 'digits', number]
const list = (s: string) => s.split(' ')

const EN: Record<string, number> = Object.fromEntries(list('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen').map((w, i) => [w, i]))
list('twenty thirty forty fifty sixty seventy eighty ninety').forEach((w, i) => { EN[w] = (i + 2) * 10 })
const BIG: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 1e5, lakhs: 1e5, lac: 1e5, crore: 1e7, crores: 1e7 }

const ADD: [number, string][] = [
  [1, 'ഒന്ന യൊന്ന ൊന്ന ഒരു'], [2, 'രണ്ട'], [3, 'മൂന്ന മൂവ'], [4, 'നാല നാലു'], [5, 'അഞ്ച യഞ്ച ഞ്ച അയ്യ യയ്യ യ്യ'], [6, 'ആറ യാറ ാറ'], [7, 'ഏഴ യേഴ േഴ'], [8, 'എട്ട യെട്ട െട്ട'], [9, 'ഒമ്പത ഒൻപത യൊമ്പത യൊൻപത ൊമ്പത ൊൻപത'],
  [10, 'പത്ത പതിന'], [11, 'പതിനൊന്ന'], [12, 'പന്ത്രണ്ട'], [13, 'പതിമൂന്ന'], [14, 'പതിനാല'], [15, 'പതിനഞ്ച പതിനയ്യ'], [16, 'പതിനാറ'], [17, 'പതിനേഴ'], [18, 'പതിനെട്ട'], [19, 'പത്തൊമ്പത പത്തൊൻപത'],
  [20, 'ഇരുപത'], [30, 'മുപ്പത'], [40, 'നാല്പത നാല്പ്പത നാൽപത നാൽപ്പത'], [50, 'അമ്പത അൻപത അന്പത'], [60, 'അറുപത'], [70, 'എഴുപത'], [80, 'എൺപത എണ്പത എമ്പത'], [90, 'തൊണ്ണൂറ'],
  [100, 'നൂറ'], [200, 'ഇരുനൂറ ഇരുന്നൂറ'], [300, 'മുന്നൂറ മുന്നുറ'], [400, 'നാനൂറ നാന്നൂറ'], [500, 'അഞ്ഞൂറ'], [600, 'അറുനൂറ അറുന്നൂറ'], [700, 'എഴുനൂറ എഴുന്നൂറ'], [800, 'എണ്ണൂറ എണ്ണുറ'], [900, 'തൊള്ളായിര'],
]
const TIMES: [number, string][] = [[1000, 'ആയിര ായിര'], [1e5, 'ലക്ഷ'], [1e7, 'കോടി']]
const words = (t: [number, string][], kind: Atom[0]) => t.flatMap(([v, ws]) => list(ws).map((w): [string, Atom] => [w, [kind, v]]))
const ML = [...words(ADD, 'add'), ...words(TIMES, 'x')].sort((a, b) => b[0].length - a[0].length)
const JOIN = /^(?:്|ം|ിന|ി|്റി|റ്റി|്റ|്ത|ത|ത്തി|ത്തിന|ു|്യ|യ)+$/
const TAIL = /^[്ംിുാെേോൽൻൾർ]{0,3}(?:ത്തി|ത്തോളം|ന്|ൽ|നും|നാണ്|യ്ക്ക്|ാണ്|ം|ും|േ|ന്റെ|ിന്റെ|ിന്|ത്തിന്|ത്തിന്റെ|ിൽ|ത്തിൽ|്റി|റ്റി|ഉം)?[്ംിു]{0,2}$/

/** The numbers inside one Malayalam word (രണ്ടായിരത്തി = 2 x 1000), or null when it is an ordinary word. */
function mlAtoms(word: string): Atom[] | null {
  let w = word.replace(/[\u200c\u200d]/g, '')
  const out: Atom[] = []
  while (w) {
    const hit = ML.find(([p]) => w.startsWith(p))
    if (hit) { out.push(hit[1]); w = w.slice(hit[0].length); continue }
    let cut = 0
    if (out.length) for (let k = 1; k < Math.min(w.length, 9) && !cut; k++) if (JOIN.test(w.slice(0, k)) && ML.some(([p]) => w.startsWith(p, k))) cut = k
    if (!cut) return out.length && TAIL.test(w) ? out : null
    w = w.slice(cut)
  }
  return out.length ? out : null
}

const UNITS: Record<string, string> = {}
for (const [u, ws] of Object.entries({
  money: 'rs rupee rupees inr', percent: 'percent percentage', kg: 'kg kgs kilo kilos kilogram kilograms', bag: 'bag bags sack sacks chakku', box: 'box boxes petti carton cartons', tin: 'tin tins',
  piece: 'piece pieces pcs', day: 'day days', bill: 'purchase purchases bill bills order orders delivery deliveries load loads', item: 'item items product products', supplier: 'supplier suppliers', broker: 'broker brokers',
  person: 'person people staff users', price: 'price prices rate rates', category: 'category categories subcategory subcategories', month: 'month months week weeks year years', other: 'hour hours minute minutes',
})) for (const w of list(ws)) UNITS[w] = u
const UNITS_ML = Object.entries({
  money: 'രൂപ', percent: 'ശതമാന', kg: 'കിലോ കെജി', bag: 'ചാക്ക ബാഗ', box: 'ബോക്സ പെട്ടി', tin: 'ടിൻ ടിന്ന', piece: 'പീസ', day: 'ദിവസ', bill: 'പർച്ചേസ ബിൽ ബില്ല ലോഡ ഡെലിവറി ഓർഡ', item: 'ഐറ്റ സാധന',
  supplier: 'സപ്ലയ', broker: 'ബ്രോക്ക', person: 'പേര ആള', month: 'മാസ ആഴ്ച വർഷ', other: 'മണിക്കൂ മിനി',
}).flatMap(([u, ws]) => list(ws).map((w): [string, string] => [w, u]))
const SKIP = new Set(list('more different other low new waiting full whole total last old indian active pending open small big'))
const MONTHS: Record<string, number> = {}
'jan january|feb february|mar march|apr april|may|jun june|jul july|aug august|sep sept september|oct october|nov november|dec december'.split('|').forEach((ms, i) => { for (const m of list(ms)) MONTHS[m] = i + 1 })
const MONTHS_ML = 'ജനുവരി|ഫെബ്രുവരി|മാർച്ച|ഏപ്രിൽ|മേയ് മെയ്|ജൂൺ|ജൂലൈ ജൂലായ്|ഓഗസ്റ്റ ആഗസ്റ്റ|സെപ്റ്റംബ|ഒക്ടോബ|നവംബ|ഡിസംബ'.split('|').flatMap((ws, i) => list(ws).map((w): [string, number] => [w, i + 1]))

const TOKEN = /\d{4}-\d\d-\d\d|[A-Za-z]+(?:[-/][A-Za-z\d]+)*[-/]\d[\dA-Za-z]*|\d{1,2}:\d\d|\d[\d,]*(?:\.\d+)?|[A-Za-z]+(?:'[a-z]+)?|[\u0d00-\u0d7f\u200c\u200d]+|[₹%]|@\d+@/g
const own = <T,>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined)
const unitOf = (t: string) => own(UNITS, t.toLowerCase().replace(/\.+$/, '')) ?? UNITS_ML.find(([w]) => t.startsWith(w))?.[1] ?? ''
const monthOf = (t: string) => own(MONTHS, t.toLowerCase()) ?? MONTHS_ML.find(([w]) => t.startsWith(w))?.[1] ?? 0
function atoms(t: string): Atom[] | null {
  if (/^\d/.test(t)) return /[:-]/.test(t) ? null : [['digits', Number(t.replace(/,/g, ''))]]
  const low = t.toLowerCase(), e = own(EN, low), b = own(BIG, low)
  if (e !== undefined) return [['add', e]]
  if (b !== undefined) return [['x', b]]
  return /^[\u0d00-\u0d7f]/.test(t) ? mlAtoms(t) : null
}

/** unit '' = not said; near = how far off a rounded figure may be ("14.7 lakh"); closed false = the text stops here, more may come */
export interface Num { value: number; unit: string; start: number; end: number; near: number; closed: boolean }

export function numbers(text: string): Num[] {
  const toks = [...text.matchAll(TOKEN)].map((m) => ({ t: m[0], a: m.index, b: m.index + m[0].length }))
  const out: Num[] = []
  let i = 0
  while (i < toks.length) {
    const { t, a, b } = toks[i]!
    if (/^\d{4}-\d\d-\d\d$/.test(t)) { out.push({ value: Number(t.slice(5, 7)) * 100 + Number(t.slice(8)), unit: 'date', start: a, end: b, near: 0, closed: true }); i++; continue }
    if (/^\d{1,2}:\d\d$/.test(t)) { out.push({ value: (Number(t.split(':')[0]) % 12) * 100 + Number(t.slice(-2)), unit: 'time', start: a, end: b, near: 0, closed: b < text.length }); i++; continue }
    if (/^[A-Za-z]/.test(t) && /[-/]\d/.test(t)) { out.push({ value: Number(/(\d+)[A-Za-z]*$/.exec(t)?.[1] ?? 0), unit: 'code', start: a, end: b, near: 0, closed: b < text.length }); i++; continue } // PUR-2026-0008
    if (!atoms(t)) { i++; continue }
    let total = 0, cur = 0, near = 0, j = i, end = b, digits = false, wordsOnly = true
    while (j < toks.length) {
      const k = toks[j]!
      if (j > i && !/^[\s-]*$/.test(text.slice(end, k.a))) break
      if (k.t.toLowerCase() === 'and' && cur + total >= 100 && toks[j + 1] && atoms(toks[j + 1]!.t) && !/^\d/.test(toks[j + 1]!.t)) { j++; end = k.b; continue }
      const got = atoms(k.t)
      if (!got) break
      const was = [total, cur, near]
      let ok = true
      for (const [kind, v] of got) {
        if (kind === 'x') {
          if (v === 100) cur = (cur || 1) * 100
          else { near = near ? near * v : 0; total += (cur || 1) * v; cur = 0 }
        } else if (kind === 'digits') {
          if (cur || (digits && !total)) { ok = false; break }
          cur = v; digits = true; wordsOnly = false
          const dot = k.t.indexOf('.')
          near = dot >= 0 ? 0.5 * 10 ** -(k.t.length - dot - 1) : 0
        } else if (cur === 0 || (cur % 100 === 0 && v < 100) || (cur % 100 >= 20 && cur % 10 === 0 && v < 10)) cur += v
        else { ok = false; break }
      }
      if (!ok) { total = was[0]!; cur = was[1]!; near = was[2]!; break }
      j++; end = k.b
    }
    let value = total + cur
    if (!total) near = 0 // only "14.7 lakh" may be rounded
    const prev = i && /^[\s.]*$/.test(text.slice(toks[i - 1]!.b, a)) ? toks[i - 1]!.t : ''
    let nxt = toks.slice(j, j + 3)
    const gap = nxt.length ? text.slice(end, nxt[0]!.a) : text.slice(end)
    const stopped = /[.!?;:]/.test(text.slice(end))
    let unit = '', closed = nxt.length > 0 || stopped
    if (prev === '₹' || /^(rs|inr)$/i.test(prev)) unit = 'money'
    else if (nxt.length && /^[\s-]*$/.test(gap)) {
      let n0 = nxt[0]!.t
      if (/^(st|nd|rd|th)$/i.test(n0)) { nxt = nxt.slice(1); n0 = nxt[0]?.t ?? '' }
      if (n0.toLowerCase() === 'of' && nxt[1] && monthOf(nxt[1].t)) n0 = nxt[1].t
      if (n0 === '%') unit = 'percent'
      else if (n0 && monthOf(n0) && value <= 31) { unit = 'date'; value = monthOf(n0) * 100 + value }
      else if (n0) {
        unit = unitOf(n0)
        if (!unit && SKIP.has(n0.toLowerCase())) { if (nxt[1]) unit = unitOf(nxt[1].t); else closed = closed && stopped }
      }
    }
    if (!unit && prev && monthOf(prev) && value <= 31) { unit = 'date'; value = monthOf(prev) * 100 + value }
    if (!unit && value >= 2020 && value <= 2039 && !wordsOnly) unit = 'year'
    if (!(wordsOnly && value === 1 && unit !== 'money')) out.push({ value, unit, start: a, end, near, closed }) // "one", "a", "ഒരു"
    i = Math.max(j, i + 1)
  }
  return out
}

const NAME_KEYS = ['name', 'item', 'supplier', 'broker', 'about', 'counted_item']
const SIZE = () => /\s*\d+(?:\.\d+)?\s*(?:KGS?|GMS?|GRAMS?|LTRS?|ML|L|G|PCS)\b\.?/gi
const MONEY_KEY = /amount|total_purchase|total$|rate|cost|price|spend|paid|balance|due_amount|profit|landing|selling/i
const PERCENT_KEY = /percent|^change$|^share$|^tax$|^discount$/i
const NOT = /\b(not|no|cannot|can't|don't|isn't|aren't)\b|ഇല്ല|അല്ല|പറ്റില്ല/i
const norm = (s: string) => s.toLowerCase().replace(/[^0-9a-z\p{Script=Malayalam}]+/gu, ' ').trim()
const base = (s: string) => norm(s.replace(SIZE(), ' ')) || norm(s)
const sentences = (t: string) => t.split(/(?<=[!?;\n])\s*|(?<=[^\s\d]\.)\s+|(?<=\d\.)\s+(?=[A-Z\p{Script=Malayalam}])/u).filter((p) => p.trim())
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const meet = (a: Set<string>, b: Set<string>) => { for (const x of a) if (b.has(x)) return true; return false }

const SAID_SAVED = /\bsaved\b(?=\s*(?:[.,!:;]|$|it\b|the\b|your\b|now\b|successfully\b|bill\b|and\b|for\b|in\b|to\b))|(?:സേവ്|\bsave)\s*(?:ചെയ്തു|ചെയ്തിട്ടുണ്ട്|ആയി|ഡ്)(?!\s*(?:തര|കൊള്ള|കഴിഞ്ഞാ|നോക്ക|വെ|വയ്))/i
const NOT_YET = /\b(?:not|never|once|when|after|until|before|if|unless|will|can|cannot|could|would|should|be|get|gets|last|yet|to)\b|n't\b|\b(?:the|a|any) saved\b|ല്ല|ഇല്ല/i
/** "It is saved", told as something that has happened. */
export const saysSaved = (sentence: string) => SAID_SAVED.test(sentence) && !NOT_YET.test(sentence) && !sentence.trimEnd().endsWith('?')

interface Fact { value: number; unit: string; owners: Set<string> }

/** Everything the database answered in this talk. */
export class Facts {
  private facts: Fact[] = []
  private said = new Set<number>() // numbers the person said
  private names = new Map<string, string>() // full name -> name without its size
  private patterns: [string, RegExp][] | null = null
  private text = ''
  /** Is there something on the screen that is not saved? Then "saved" is not true. */
  unsaved: () => boolean = () => false
  /** The last wrong sentence said that something was saved. */
  claimed = false

  get empty() { return !this.facts.length && !this.names.size }

  /** The person's own words: their number may come back in a question, or as "not 200". */
  hear(text: string) {
    for (const n of numbers(text)) this.said.add(n.value)
    this.text += ' ' + norm(text)
  }
  add(obj: unknown) {
    this.collect(obj)
    this.patterns = null
    this.walk(obj, new Set(), '')
  }

  private collect(obj: unknown) {
    if (Array.isArray(obj)) return obj.forEach((x) => this.collect(x))
    if (!obj || typeof obj !== 'object') return
    const o = obj as Record<string, unknown>
    const keys = 'id' in o || 'to' in o || 'sub' in o ? [...NAME_KEYS, 'title', 'label'] : NAME_KEYS
    for (const k of keys) {
      const v = o[k]
      if (typeof v === 'string' && base(v).length > 2 && !/^\d+$/.test(norm(v)) && !this.names.has(norm(v))) this.names.set(norm(v), base(v))
    }
    Object.values(o).forEach((v) => this.collect(v))
  }
  /** The names a text speaks of. With its size said ("sugar 50 kg") only that one, without it every size. */
  private named(normal: string): Set<string> {
    const padded = ` ${normal} `, tight = normal.replaceAll(' ', '')
    const out = new Set<string>(), bases = new Set<string>()
    for (const [n, b] of this.names) if (tight.includes(n.replaceAll(' ', '')) && padded.includes(` ${b.split(' ')[0]}`)) { out.add(n); if (b !== n) bases.add(b) }
    for (const [n, b] of this.names) if (!bases.has(b) && padded.includes(` ${b} `)) out.add(n)
    return out
  }
  private put(value: number, unit: string, owners: Set<string>) { this.facts.push({ value: Math.abs(value), unit, owners }) }

  private walk(obj: unknown, owners: Set<string>, key: string) {
    if (obj === null || obj === undefined || typeof obj === 'boolean') return
    if (Array.isArray(obj)) return obj.forEach((x) => this.walk(x, owners, key))
    if (typeof obj === 'number') return this.put(obj, PERCENT_KEY.test(key) ? 'percent' : '', owners)
    if (typeof obj === 'string') {
      if (!obj || ['id', 'to', 'icon', 'tone'].includes(key)) return
      this.text += ' ' + norm(obj)
      for (const part of sentences(obj)) {
        const named = this.named(norm(part)), who = named.size ? named : owners
        for (const n of numbers(this.mask(part).text)) this.put(n.value, n.unit, who)
      }
      for (const m of obj.matchAll(SIZE())) for (const n of numbers(m[0])) this.put(n.value, n.unit, new Set())
      return
    }
    const o = obj as Record<string, unknown>
    const strings = Object.entries(o).filter(([k, v]) => typeof v === 'string' && [...NAME_KEYS, 'title', 'label', 'sub', 'note'].includes(k)).map(([, v]) => v as string).join(' ; ')
    const named = this.named(norm(strings)), mine = named.size ? named : owners
    const kind = typeof o.kind === 'string' ? o.kind : '', unit = typeof o.unit === 'string' ? o.unit : ''
    const first = (s: string) => s.split(/[^A-Za-z]+/).filter(Boolean).map(unitOf).find(Boolean) ?? ''
    const saidUnit = kind === 'money' ? '' : first(unit), label = first(typeof o.label === 'string' ? o.label : '')
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'number') this.put(v, PERCENT_KEY.test(k) ? 'percent' : kind === 'money' ? 'money' : ['value', 'qty', 'max'].includes(k) ? saidUnit || label : MONEY_KEY.test(k) ? 'money' : unit ? saidUnit : '', mine)
      else this.walk(v, mine, k)
    }
  }

  /** Names out of the way, so "SUGAR 50KG" is not read as fifty kilos and an "and" inside a name splits nothing. */
  private mask(text: string): { text: string; found: Map<string, string> } {
    this.patterns ??= [...this.names.keys()].sort((a, b) => b.length - a.length).flatMap((full): [string, RegExp][] => {
      const parts = full.match(/[a-z\p{Script=Malayalam}]+|\d+/gu)
      return parts ? [[full, new RegExp(`(?<![0-9A-Za-z\\u0d00-\\u0d7f])${parts.map(escape).join('[^0-9A-Za-z\\u0d00-\\u0d7f@]*')}(?![0-9A-Za-z])`, 'gi')]] : []
    })
    const found = new Map<string, string>()
    for (const [full, re] of this.patterns) text = text.replace(re, () => { const mark = `@${found.size}@`; found.set(mark, full); return mark })
    return { text, found }
  }

  private holds(n: Num, named: Set<string>, loose: boolean): boolean {
    return this.facts.some((f) => {
      const same = Math.abs(f.value - n.value) <= Math.max(n.near, 0.005) || (!['date', 'time', 'code'].includes(f.unit) && Number.isInteger(n.value) && Math.floor(f.value + 0.5) === n.value)
      if (!same) return false
      const fu = f.unit, nu = n.unit
      if (fu === 'code') { if (!['', 'code', 'bill'].includes(nu)) return false }
      else if (!(loose || !fu || !nu || fu === nu || (fu === 'price' && (nu === 'money' || nu === 'item')) || (nu === 'price' && (fu === 'money' || fu === 'item')))) return false
      else if (['date', 'time', 'percent', 'money'].includes(nu) && fu !== nu && !(fu === '' && (nu === 'percent' || nu === 'money')) && !(fu === 'price' && nu === 'money')) return false
      return !(named.size && f.owners.size && !meet(named, f.owners))
    })
  }

  /** 'ok', 'bad', or 'wait' when the text stops in the middle of a number (only while it is still being spoken). */
  check(text: string, final = true): 'ok' | 'bad' | 'wait' {
    let waiting = false
    const parts = sentences(text)
    for (const [k, sentence] of parts.entries()) {
      const open = !final && k === parts.length - 1
      if (saysSaved(sentence) && this.unsaved()) {
        if (open) { waiting = true; continue }
        this.claimed = true
        return 'bad'
      }
      const { text: masked, found } = this.mask(sentence)
      const asks = sentence.trimEnd().endsWith('?')
      const all = new Set([...found.values(), ...this.named(norm(sentence))])
      const clauses = masked.split(/,(?!\d)|;| and | but |(?<=\s)എന്നാൽ|(?<=\s)പക്ഷേ/)
      for (const [c, clause] of clauses.entries()) {
        const here = new Set([...(clause.match(/@\d+@/g) ?? []).map((m) => found.get(m)!), ...this.named(norm(clause.replace(/@\d+@/g, ' ')))])
        const tail = open && c === clauses.length - 1
        for (const n of numbers(clause)) {
          if (n.unit === 'year' || n.unit === 'other' || (!n.unit && n.value <= 3 && n.closed)) continue
          const still = tail && !n.closed && !clause.slice(n.end).trim()
          if (this.holds(n, here.size ? here : all, still)) continue // what is said so far is true; if more makes it wrong, the voice stops there
          if (this.said.has(n.value) && (asks || ['day', 'date', 'month'].includes(n.unit) || NOT.test(sentence))) continue
          if (still || (open && this.said.has(n.value))) { waiting = true; continue }
          return 'bad'
        }
      }
    }
    return waiting ? 'wait' : 'ok'
  }
}
