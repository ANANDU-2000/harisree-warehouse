import { describe, expect, it } from 'vitest'
import { inMalayalam } from './talkWords'
import { spokenParts } from './spokenParts'

const marked = (t: string, names: string[] = []) => spokenParts(t, names).filter((p) => p.kind).map((p) => `${p.kind}:${p.text}`)

describe('names and numbers in colour', () => {
  it('finds the item, the bags and the price, and keeps every letter', () => {
    const t = '20 bags of SUGAR 50KG at ₹1,900 per bag, total ₹38,000.'
    expect(marked(t, ['SUGAR 50KG', 'SUGAR'])).toEqual(['qty:20 bags', 'name:SUGAR 50KG', 'money:₹1,900', 'money:₹38,000'])
    expect(spokenParts(t, ['SUGAR 50KG']).map((p) => p.text).join('')).toBe(t)
  })
  it('works in Malayalam and mixed talk', () => expect(marked('പഞ്ചസാര 20 ചാക്ക്, ചാക്കിന് 1,900 രൂപ, 2 percent', ['പഞ്ചസാര'])).toEqual(['name:പഞ്ചസാര', 'qty:20 ചാക്ക്', 'money:1,900 രൂപ', 'money:2 percent']))
  it('a name with signs in it is safe, and no names is fine', () => { expect(marked('A+B (new) came', ['A+B (new)'])).toEqual(['name:A+B (new)']); expect(marked('hello')).toEqual([]) })
})
describe('panel words', () => it('Malayalam, also with a name inside; unknown stays as it is', () => {
  expect(inMalayalam('How many?')).toBe('എത്ര?')
  expect(inMalayalam("No broker matches 'Ravi'.")).toContain('Ravi')
  expect(inMalayalam('SREE TRADERS')).toBe('SREE TRADERS')
}))
