import { beforeEach, describe, expect, it, vi } from 'vitest'
import { feedback, isMuted, setMuted } from './feedback'

describe('feedback', () => {
  beforeEach(() => { localStorage.clear(); vi.restoreAllMocks() })
  it('is unmuted by default and remembers the mute switch', () => {
    expect(isMuted()).toBe(false)
    setMuted(true); expect(isMuted()).toBe(true)
    setMuted(false); expect(isMuted()).toBe(false)
  })
  it('vibrates unless muted and never throws without WebAudio', () => {
    const v = vi.fn(); Object.defineProperty(navigator, 'vibrate', { value: v, configurable: true })
    expect(() => feedback('scan')).not.toThrow()
    expect(v).toHaveBeenCalledWith(40)
    v.mockClear(); setMuted(true); feedback('error')
    expect(v).not.toHaveBeenCalled()
  })
})
