import { beforeEach, describe, expect, it } from 'vitest'
import { createEar, restLeft, setWake, talkEnded, useWake } from './wakeWord'

describe('Hey Sri', () => {
  beforeEach(() => setWake(true))
  it('one short high score is a cough, two in a row or a very high one are the words', () => {
    const ear = createEar(0.5)
    expect([0.1, 0.6, 0.2, 0.6, 0.1].map(ear)).toEqual([false, false, false, false, false])
    expect([0.6, 0.6].map(ear)).toEqual([false, true])
    expect([0.0, 0.9].map(ear)).toEqual([false, true])
  })
  it('three talks for nothing in ten minutes: it rests for ten, a real talk forgets them', () => {
    expect([talkEnded(false, 0), talkEnded(false, 60_000), talkEnded(true, 70_000), talkEnded(false, 80_000), talkEnded(false, 90_000)]).toEqual([false, false, false, false, false])
    expect(talkEnded(false, 100_000)).toBe(true)
    expect(restLeft(100_000)).toBe(600_000)
    expect(restLeft(700_001)).toBe(0)
  })
  it('three wrong wakes over a whole day are no reason to rest', () => {
    expect([0, 1, 2, 3].map((n) => talkEnded(false, n * 400_000))).toEqual([false, false, false, false])
  })
  it('the switch is kept on this phone', () => {
    expect(localStorage.getItem('hx.wake')).toBe('1')
    setWake(false)
    expect(useWake.getState()).toMatchObject({ on: false, state: 'off' })
  })
})
