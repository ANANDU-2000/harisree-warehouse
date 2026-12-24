import { describe, expect, it } from 'vitest'
import { createGate, crossings, type Heard } from './noiseGate'

const run = (pieces: Heard[], floor = 0.008) => { const g = createGate(); return pieces.map((p) => g.hears(p, floor)) }
const speech = (n: number, loud = 0.12): Heard[] => Array.from({ length: n }, (_, i) => ({ rms: loud * (0.6 + 0.4 * Math.abs(Math.sin(i * 0.9))), crossings: 0.08 }))
const tone = (hz: number, n = 640) => Int16Array.from({ length: n }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * hz * i) / 16000)))

describe('who may cut the voice off', () => {
  it('a person speaking to the phone, after about a quarter second', () => {
    const r = run(speech(12))
    expect(r.slice(0, 5)).not.toContain(true)
    expect(r[7]).toBe(true)
  })
  it('not a door or a dropped tin: loud but short', () => expect(run([...speech(3, 0.5), ...Array<Heard>(20).fill({ rms: 0.006, crossings: 0.05 })])).not.toContain(true))
  it('not a horn or a machine: loud, long, level', () => expect(run(Array<Heard>(50).fill({ rms: 0.2, crossings: 0.05 }))).not.toContain(true))
  it('not a far voice or the phone hearing itself: quiet', () => expect(run(speech(50, 0.028))).not.toContain(true))
  it('not a voice that is no louder than a loud shop', () => expect(run(speech(50, 0.12), 0.05)).not.toContain(true))
  it('not a rumble or a hiss', () => {
    expect(run(speech(30).map((x) => ({ ...x, crossings: 0.005 })))).not.toContain(true)
    expect(run(speech(30).map((x) => ({ ...x, crossings: 0.5 })))).not.toContain(true)
  })
  it('stays open over a short pause and closes after the sentence', () => {
    const quiet = { rms: 0.005, crossings: 0.05 }
    const r = run([...speech(10), ...Array<Heard>(10).fill(quiet), ...speech(3), ...Array<Heard>(25).fill(quiet)])
    expect(r.slice(9, 23)).not.toContain(false)
    expect(r.at(-1)).toBe(false)
  })
  it('counts how often a sound crosses zero', () => {
    expect(crossings(tone(200))).toBeCloseTo(0.025, 2)
    expect(crossings(tone(5000))).toBeGreaterThan(0.5)
  })
})
