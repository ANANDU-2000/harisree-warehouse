import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Facts, numbers } from './grounded'
import { malayalamNumber } from './malayalamNumber'

/** The same list as the server's test: the typed answer and the spoken one follow one rule. */
const CASES = JSON.parse(readFileSync('../backend/tests/grounding_cases.json', 'utf8')) as {
  numbers: [string, [number, string][]][]; facts: Record<string, unknown>; checks: [string, string, string, string][]; spoken: [string, string[], string[]][]
}
const factsOf = (key: string, heard = '') => { const f = new Facts(); if (key) f.add(CASES.facts[key]); if (heard) f.hear(heard); return f }

describe('the truth check of the voice', () => {
  it.each(CASES.numbers)('reads the numbers of "%s"', (text, want) => expect(numbers(text).map((n) => [n.value, n.unit])).toEqual(want))
  it.each(CASES.checks)('%s | %s | %s', (key, heard, text, want) => expect(factsOf(key, heard).check(text)).toBe(want))
  it.each(CASES.spoken)('%s, piece by piece', (key, pieces, want) => {
    const f = factsOf(key)
    let text = ''
    expect(pieces.map((p) => f.check((text += p), false))).toEqual(want)
  })
  it('reads every number the app itself writes in Malayalam words', () => {
    const wrong: string[] = []
    for (const n of [...Array(1200).keys()].slice(2).concat([1466000, 25000, 99999, 100000, 250050, 1303111, 2150, 5000, 15000, 10000000, 12345678])) {
      const w = malayalamNumber(n)
      if (w && numbers(w)[0]?.value !== n) wrong.push(`${n} ${w} -> ${numbers(w).map((x) => x.value).join(' + ')}`)
    }
    expect(wrong).toEqual([])
  })
})

describe('"saved" is only said when it is saved', () => {
  it.each(['It is saved.', 'Saved, bill PUR-2026-0001.', 'I have saved the purchase.', 'സേവ് ചെയ്തു. ഇരുപത് ചാക്ക് വാങ്ങിയത് വരവുവെച്ചു.', 'ഓൾറെഡി സേവ് ആയിട്ടുണ്ട്.', 'സേവ് ചെയ്തു കഴിഞ്ഞു.', 'സാധനങ്ങൾ സേവ്ഡ് ആണ്.'])('%s', (t) => {
    const f = new Facts()
    f.add({ say: 'bill PUR-2026-0001, 20 bags' })
    expect(f.check(t)).toBe('ok')
    f.unsaved = () => true
    expect(f.check(t)).toBe('bad')
  })
  it.each(['It is not saved yet.', 'Shall I save it?', 'Once it is saved I will tell you.', 'It will be saved after your yes.', 'സേവ് ചെയ്യട്ടെ?', 'ഇത് സേവ് ചെയ്തിട്ടില്ല.', 'സേവ് ആയിട്ടില്ല.', 'സേവ് ചെയ്തു തരാം.', 'I cannot save this without the item name.', 'The last saved price is not known.'])('%s is fine', (t) => {
    const f = new Facts()
    f.unsaved = () => true
    expect(f.check(t)).toBe('ok')
  })
})
