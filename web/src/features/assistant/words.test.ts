import { describe, expect, it } from 'vitest'
import { pieces } from './Rich'
import { suggestionsFor } from './SuggestedPrompts'
import { hasMalayalam, word } from './words'

const looks = (t: string, names: string[] = []) => Object.fromEntries(pieces(t, names).filter((p) => p.look).map((p) => [p.t, p.look]))

describe('labels in Malayalam', () => {
  it('leaves English and names alone', () => {
    expect(word('Low stock', 'en')).toBe('Low stock')
    expect(word('SHRI KRISHNA TRADING CO.', 'ml')).toBe('SHRI KRISHNA TRADING CO.')
  })
  it.each(['Low stock', 'Spend by supplier', 'Price per bag', 'a bag', 'Reorder level 20 bags', 'Order 5 bags or more', '3 purchases', 'Up 5%', 'Was ₹40 a kg. Up 5%', '01 Dec to 24 Dec 2026', 'Today · SUGAR · PUR-1', 'PUR-1 · On the way', 'Had 5, now 3', 'yesterday 5:10 pm'])('%s', (s) => expect(hasMalayalam(word(s, 'ml'))).toBe(true))
  it('offers Malayalam questions to everyone at any hour', () => {
    for (const role of ['staff', 'owner', 'admin', 'manager']) for (const h of [8, 14, 20]) expect(suggestionsFor(role, h, 'ml').every(hasMalayalam)).toBe(true)
  })
})

describe('important parts are found by themselves', () => {
  it('English', () => expect(looks('3 items are low. Most urgent: KOLAM RICE, 0 bags left. You bought for ₹1,18,000.', ['KOLAM RICE'])).toEqual({ '3 items': 'bold', 'are low': 'warn', 'KOLAM RICE': 'bold', '0 bags': 'bold', '₹1,18,000': 'money' }))
  it('good news is not a warning', () => expect(looks('Nothing is low. Every item is above its reorder level.')).toEqual({ 'Nothing is low': 'good' }))
  it('Malayalam', () => expect(looks('3 ഐറ്റം കുറവാണ്, അതിൽ 2 എണ്ണം തീർന്നു. 5000 രൂപയ്ക്ക് വാങ്ങി.')).toEqual({ '3 ഐറ്റം': 'bold', 'കുറവാണ്': 'warn', '2 എണ്ണം': 'bold', 'തീർന്നു': 'bad', '5000 രൂപയ്ക്ക്': 'money' }))
  it('marks what the AI marked, and a bill number is not a quantity', () => expect(looks('**Call Suraj** about PUR-2026-0012')).toEqual({ 'Call Suraj': 'bold' }))
})
