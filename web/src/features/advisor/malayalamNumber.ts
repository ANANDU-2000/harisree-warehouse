/** Numbers as Malayalam words. Left to itself the voice sometimes says a wrong number in Malayalam, so it is given the words to read. */
const ONES = ['', 'ഒന്ന്', 'രണ്ട്', 'മൂന്ന്', 'നാല്', 'അഞ്ച്', 'ആറ്', 'ഏഴ്', 'എട്ട്', 'ഒമ്പത്', 'പത്ത്', 'പതിനൊന്ന്', 'പന്ത്രണ്ട്', 'പതിമൂന്ന്', 'പതിനാല്', 'പതിനഞ്ച്', 'പതിനാറ്', 'പതിനേഴ്', 'പതിനെട്ട്', 'പത്തൊമ്പത്']
const TENS = ['', '', 'ഇരുപത്', 'മുപ്പത്', 'നാല്പത്', 'അമ്പത്', 'അറുപത്', 'എഴുപത്', 'എൺപത്', 'തൊണ്ണൂറ്']
const TENS_AND = ['', '', 'ഇരുപത്തി', 'മുപ്പത്തി', 'നാല്പത്തി', 'അമ്പത്തി', 'അറുപത്തി', 'എഴുപത്തി', 'എൺപത്തി', 'തൊണ്ണൂറ്റി']
const AFTER_I = ['', 'യൊന്ന്', 'രണ്ട്', 'മൂന്ന്', 'നാല്', 'യഞ്ച്', 'യാറ്', 'യേഴ്', 'യെട്ട്', 'യൊമ്പത്']
const HUNDREDS = ['', 'നൂറ്', 'ഇരുനൂറ്', 'മുന്നൂറ്', 'നാനൂറ്', 'അഞ്ഞൂറ്', 'അറുനൂറ്', 'എഴുനൂറ്', 'എണ്ണൂറ്', 'തൊള്ളായിരം']

const under100 = (n: number) => (n < 20 ? ONES[n]! : n % 10 ? TENS_AND[Math.floor(n / 10)]! + AFTER_I[n % 10]! : TENS[n / 10]!)
function thousands(n: number): string { // 1 to 99
  if (n === 1) return 'ആയിരം'
  if (n === 3) return 'മൂവായിരം'
  if (n === 5) return 'അയ്യായിരം'
  if (n === 10) return 'പതിനായിരം'
  const w = under100(n)
  if (w.endsWith('യഞ്ച്')) return w.replace(/യഞ്ച്$/, 'യയ്യായിരം')
  if (w.endsWith('നഞ്ച്')) return w.replace(/നഞ്ച്$/, 'നയ്യായിരം')
  if (w.endsWith('പത്')) return w.replace(/ത്$/, 'തിനായിരം')
  return w.replace(/്$/, 'ായിരം')
}
/** Whole numbers from 1; anything else is null and stays as digits. */
export function malayalamNumber(n: number): string | null {
  if (!Number.isInteger(n) || n < 1 || n >= 1e9) return null
  const crore = Math.floor(n / 1e7), lakh = Math.floor((n % 1e7) / 1e5), th = Math.floor((n % 1e5) / 1000), h = Math.floor((n % 1000) / 100), rest = n % 100
  const out: string[] = []
  if (crore) out.push(`${crore === 1 ? 'ഒരു' : under100(crore)} കോടി`)
  if (lakh) out.push(`${lakh === 1 ? 'ഒരു' : under100(lakh)} ${n % 1e5 ? 'ലക്ഷത്തി' : 'ലക്ഷം'}`)
  if (th) out.push(n % 1000 ? thousands(th).replace(/ം$/, 'ത്തി') : thousands(th))
  if (h) out.push(!rest ? HUNDREDS[h]! : h === 9 ? 'തൊള്ളായിരത്തി' : HUNDREDS[h]!.replace(/്$/, '്റി'))
  if (rest) out.push(under100(rest))
  return out.join(' ')
}
/** The numbers of a sentence as words. Digits that belong to a name, a code or a date (50KG, PUR-2026-0008) stay. */
export const malayalamNumbers = (text: string) =>
  text.replace(/(₹\s?)?(?<![\p{L}\p{M}\d.,:/-])(\d[\d,]*)(?:\.0+)?(?![\d.,]*\d|[-/:]?[A-Za-z]|\s?KG\b)(\s*രൂപ)?/gu, (all, rs: string | undefined, d: string, word: string | undefined) => {
    const tail = /,+$/.exec(d)?.[0] ?? ''
    const w = malayalamNumber(Number(d.replace(/,/g, '')))
    return w ? w + (rs || word ? ' രൂപ' : '') + tail : all
  })
