/** Names, quantities and money inside what was said, so they can be shown in colour while people talk. */
export type Part = { text: string; kind: 'name' | 'qty' | 'money' | null }
const N = '\\d[\\d,]*(?:\\.\\d+)?'
const UNIT = 'bags?|sacks?|kgs?|kilos?|boxe?s?|tins?|pieces?|pcs|ചാക്ക്|ചാക്കിന്|ബാഗ്|കിലോ|കെജി|ബോക്സ്|പെട്ടി|ടിൻ|പീസ്'
const MONEY = `₹\\s?${N}(?:\\s?(?:lakh|crore|ലക്ഷം|കോടി))?|${N}\\s?(?:rupees|rs|രൂപ|percent|%|ശതമാനം)`
const safe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function spokenParts(text: string, names: string[]): Part[] {
  const known = [...new Set(names.map((n) => n.trim()).filter((n) => n.length > 2))].sort((a, b) => b.length - a.length).slice(0, 60)
  const re = new RegExp([known.length ? `(?<name>${known.map(safe).join('|')})` : '', `(?<money>${MONEY})`, `(?<qty>${N}\\s?(?:${UNIT})(?![a-z]))`].filter(Boolean).join('|'), 'giu')
  const out: Part[] = []
  let at = 0
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), kind: null })
    out.push({ text: m[0], kind: m.groups?.name ? 'name' : m.groups?.money ? 'money' : 'qty' })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at), kind: null })
  return out
}
