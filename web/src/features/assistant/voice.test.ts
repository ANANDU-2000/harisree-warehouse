import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEndpointer } from './endpointer'
import { createVoicePlayer } from './voicePlayer'

class FakeAudio {
  static all: FakeAudio[] = []
  src = ''; ended = false; playing = false
  onplaying: (() => void) | null = null; onended: (() => void) | null = null; onpause: (() => void) | null = null; onerror: (() => void) | null = null
  constructor() { FakeAudio.all.push(this) }
  play() { this.playing = true; this.ended = false; this.onplaying?.(); return Promise.resolve() }
  pause() { if (this.playing) { this.playing = false; this.onpause?.() } }
  end() { this.playing = false; this.ended = true; this.onpause?.(); this.onended?.() }
}
type U = { text: string; onstart?: (() => void) | null; onend?: (() => void) | null }
let said: U[]
let speaking: boolean[]
beforeEach(() => {
  FakeAudio.all = []; said = []; speaking = []
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('SpeechSynthesisUtterance', class { onstart = null; onend = null; onerror = null; lang = ''; text: string; constructor(t: string) { this.text = t } })
  vi.stubGlobal('speechSynthesis', { speak: (u: U) => { said.push(u); u.onstart?.() }, cancel: vi.fn() })
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('voice player', () => {
  it('a new reply ends the one before it, and only one sound source exists', async () => {
    const p = createVoicePlayer((v) => speaking.push(v))
    const a = p.speak('one', { b64: 'AA' })
    const b = p.speak('two', { b64: 'BB' })
    expect(await a).toBe('stopped')
    expect(FakeAudio.all).toHaveLength(1)
    expect(FakeAudio.all[0]!.src).toContain('BB')
    FakeAudio.all[0]!.end()
    expect(await b).toBe('ended')
    expect(speaking.at(-1)).toBe(false)
  })
  it('a late "finished" from an old phone voice does not switch off the new reply', async () => {
    const p = createVoicePlayer((v) => speaking.push(v))
    void p.speak('old')
    const late = said[0]!.onend
    void p.speak('new', { b64: 'AA' })
    late?.()
    expect(FakeAudio.all[0]!.playing).toBe(true)
    expect(speaking.at(-1)).toBe(true)
  })
  it('stop ends it at once and reports a tap is needed when the browser blocks sound', async () => {
    const p = createVoicePlayer((v) => speaking.push(v))
    const a = p.speak('x'); p.stop()
    expect(await a).toBe('stopped')
    FakeAudio.prototype.play = vi.fn(() => Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' })))
    expect(await p.speak('x', { b64: 'AA' })).toBe('blocked')
  })
  it('does not wait forever for a phone with no voice', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('speechSynthesis', { speak: () => undefined, cancel: vi.fn() })
    const r = createVoicePlayer(() => undefined).speak('x')
    vi.advanceTimersByTime(6100)
    expect(await r).toBe('failed')
  })
})

describe('end of speech', () => {
  const run = (parts: [number, number][]) => {
    const judge = createEndpointer()
    let t = 0
    for (const [rms, ms] of parts) for (const end = t + ms; t < end; t += 50) { const v = judge(rms, t); if (v !== 'wait') return { v, t } }
    return { v: 'wait', t }
  }
  it('finishes about 1.3 s after the person stops, not in a short pause', () => {
    expect(run([[0.002, 500], [0.2, 1500], [0.003, 800], [0.2, 1000]]).v).toBe('wait')
    const r = run([[0.002, 500], [0.2, 1500], [0.003, 4000]])
    expect(r.v).toBe('done')
    expect(r.t).toBeGreaterThanOrEqual(3200); expect(r.t).toBeLessThan(3600)
  })
  it('gives up when nobody speaks, and a knock is not speech', () => {
    expect(run([[0.002, 12000]])).toMatchObject({ v: 'silent' })
    expect(run([[0.002, 1000], [0.4, 100], [0.002, 12000]])).toMatchObject({ v: 'silent' })
  })
  it('still finishes with a steady fan in the background', () => {
    expect(run([[0.03, 500], [0.3, 2000], [0.03, 4000]]).v).toBe('done')
  })
})
