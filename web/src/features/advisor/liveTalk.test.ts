import { describe, expect, it } from 'vitest'
import { inOneLanguage } from './liveTalk'
import { malayalamNumber as w, malayalamNumbers } from './malayalamNumber'

describe('Malayalam number words', () => {
  it.each([
    [1, 'ഒന്ന്'], [25, 'ഇരുപത്തിയഞ്ച്'], [68, 'അറുപത്തിയെട്ട്'], [90, 'തൊണ്ണൂറ്'], [99, 'തൊണ്ണൂറ്റിയൊമ്പത്'], [100, 'നൂറ്'], [150, 'നൂറ്റി അമ്പത്'], [900, 'തൊള്ളായിരം'],
    [2100, 'രണ്ടായിരത്തി നൂറ്'], [5000, 'അയ്യായിരം'], [5800, 'അയ്യായിരത്തി എണ്ണൂറ്'], [5900, 'അയ്യായിരത്തി തൊള്ളായിരം'], [15000, 'പതിനയ്യായിരം'], [20000, 'ഇരുപതിനായിരം'], [29000, 'ഇരുപത്തിയൊമ്പതിനായിരം'],
    [66000, 'അറുപത്തിയാറായിരം'], [90000, 'തൊണ്ണൂറായിരം'], [100000, 'ഒരു ലക്ഷം'], [1466000, 'പതിനാല് ലക്ഷത്തി അറുപത്തിയാറായിരം'], [899000, 'എട്ട് ലക്ഷത്തി തൊണ്ണൂറ്റിയൊമ്പതിനായിരം'], [12345678, 'ഒരു കോടി ഇരുപത്തിമൂന്ന് ലക്ഷത്തി നാല്പത്തിയയ്യായിരത്തി അറുനൂറ്റി എഴുപത്തിയെട്ട്'],
  ])('%i', (n, words) => expect(w(n)).toBe(words))
  it('leaves what it cannot say as digits', () => { expect(w(0)).toBeNull(); expect(w(2.5)).toBeNull(); expect(w(-3)).toBeNull() })
  it('changes amounts and keeps names, codes and dates', () => {
    expect(malayalamNumbers('TOOR DAL FATKA 50KG: 5 ചാക്ക്, ആകെ ₹29,000.')).toBe('TOOR DAL FATKA 50KG: അഞ്ച് ചാക്ക്, ആകെ ഇരുപത്തിയൊമ്പതിനായിരം രൂപ.')
    expect(malayalamNumbers('ആകെ 29,000 രൂപ')).toBe('ആകെ ഇരുപത്തിയൊമ്പതിനായിരം രൂപ')
    expect(malayalamNumbers('bill PUR-2026-0008, 916 RAVA 30 KG, 42.5 രൂപ')).toContain('PUR-2026-0008')
    expect(malayalamNumbers('RAVA 30 KG, 42.5 രൂപ')).toBe('RAVA 30 KG, 42.5 രൂപ')
  })
})

describe('one language for the voice', () => {
  const v = { read_back: { en: '5 bags', ml: '5 ചാക്ക്' }, rows: [{ name: 'SUGAR 50KG', value: 1466000 }] }
  it('English in, English out, figures untouched', () => expect(inOneLanguage(v, 'how many')).toEqual({ read_back: '5 bags', rows: [{ name: 'SUGAR 50KG', value: 1466000 }] }))
  it('Malayalam in, Malayalam words out', () => expect(inOneLanguage(v, 'എത്ര')).toEqual({ read_back: 'അഞ്ച് ചാക്ക്', rows: [{ name: 'SUGAR 50KG', value: 'പതിനാല് ലക്ഷത്തി അറുപത്തിയാറായിരം' }] }))
  it('nothing heard yet: both languages', () => expect(inOneLanguage(v, ' ')).toEqual(v))
})
