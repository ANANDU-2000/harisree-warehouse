import { describe, expect, it } from 'vitest'
import { Facts } from './grounded'
import { createVoiceGate } from './voiceGate'

const sound = (s: number) => btoa('x'.repeat(Math.round(s * 48_000)))
function talk(...facts: unknown[]) {
  const f = new Facts()
  facts.forEach((x) => f.add(x))
  let heard = 0
  const g = createVoiceGate(f, (b) => { heard += (b.length * 3) / 4 / 48_000 })
  return { g, heard: () => Math.round(heard * 10) / 10 }
}
const rice = { title: 'RICE', metrics: [{ label: 'Warehouse', value: 40, unit: 'bags', kind: 'qty' }], say: { en: 'RICE: 40 bags in the warehouse.' } }

describe('only true words are heard', () => {
  it('a true answer is played as it comes', () => {
    const { g, heard } = talk(rice)
    g.sound(sound(0.3))
    expect(heard()).toBe(0) // no words yet
    expect(g.text('Rice has forty bags ')).toBe(false)
    expect(heard()).toBe(0.3)
    g.sound(sound(0.5)) // the sound of words that passed
    expect(heard()).toBe(0.8)
    g.sound(sound(3)) // more sound than those words can have: wait for the next ones
    expect(heard()).toBe(0.8)
    g.text('in the warehouse.')
    expect(heard()).toBe(3.8)
    expect(g.end()).toBe('ok')
    expect(g.shown()).toBe('Rice has forty bags in the warehouse.')
  })
  it('a wrong figure is stopped before its sound, in English and Malayalam', () => {
    for (const [ok, lie] of [['Rice has ', 'four hundred bags in the warehouse.'], ['അരി ', 'നാനൂറ് ബാഗ് ഉണ്ട്.']] as const) {
      const { g, heard } = talk(rice)
      g.sound(sound(0.2)); g.text(ok)
      const before = heard()
      g.sound(sound(2))
      expect(g.text(lie)).toBe(true)
      g.sound(sound(2))
      expect(heard()).toBe(before)
      expect(g.stopped()).toBe(true)
      expect(g.shown()).toBe(ok)
      g.reset()
      expect(g.text('Rice has forty bags.')).toBe(false)
    }
  })
  it('a number still being said is heard only while it is the saved one, and never its wrong end', () => {
    const { g, heard } = talk(rice)
    g.sound(sound(0.2))
    g.text('Rice has forty')
    const true_ = heard()
    g.sound(sound(1))
    expect(g.text(' thousand bags.')).toBe(true)
    expect(heard()).toBe(true_)
    const other = talk(rice)
    other.g.sound(sound(0.2))
    other.g.text('Rice has thirty')
    expect(other.heard()).toBe(0)
  })
  it('sound whose words never came is not played', () => {
    const { g, heard } = talk(rice)
    g.sound(sound(2))
    expect(g.end()).toBe('silent')
    expect(heard()).toBe(0)
  })
})
