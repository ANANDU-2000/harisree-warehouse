/** UI sounds, WebAudio only (no files). Global switch: localStorage 'hx.sound' ('0' = off, default on). Volume 0.15. */
import { isMuted as legacyMuted, soundsHeld } from '@/lib/feedback'

export type Sfx = 'tap' | 'success' | 'error' | 'add'
const KEY = 'hx.sound'
const VOL = 0.15
let ctx: AudioContext | null = null
let unlocked = false

export const soundOn = (): boolean => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } }
export const setSoundOn = (on: boolean) => { try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* private mode */ } }

function ac(): AudioContext | null {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    ctx ??= new AC()
    return ctx
  } catch { return null }
}

/** Browsers block audio until a user gesture: resume the context on the first one. */
if (typeof window !== 'undefined') {
  const unlock = () => {
    if (unlocked) return
    unlocked = true
    const a = ac()
    if (a && a.state === 'suspended') void a.resume()
    for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.removeEventListener(ev, unlock)
  }
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, unlock, { passive: true })
}

interface Note { f: number; ms: number; at?: number; type?: OscillatorType; to?: number; v?: number }
const NOTES: Record<Sfx, Note[]> = {
  tap: [{ f: 1800, ms: 28, v: 0.5 }],
  add: [{ f: 520, to: 880, ms: 90 }],
  success: [{ f: 784, ms: 80 }, { f: 1175, ms: 140, at: 0.08 }],
  error: [{ f: 180, ms: 150, type: 'sawtooth', v: 0.7 }, { f: 140, ms: 180, at: 0.14, type: 'sawtooth', v: 0.7 }],
}

export function play(kind: Sfx) {
  if (!soundOn() || legacyMuted() || soundsHeld()) return
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches && kind === 'tap') return
  const a = ac()
  if (!a || a.state === 'closed') return
  if (a.state === 'suspended') { void a.resume(); if (!unlocked) return }
  const t0 = a.currentTime
  for (const n of NOTES[kind]) {
    const o = a.createOscillator(), g = a.createGain()
    const s = t0 + (n.at ?? 0), e = s + n.ms / 1000
    o.type = n.type ?? 'sine'
    o.frequency.setValueAtTime(n.f, s)
    if (n.to) o.frequency.exponentialRampToValueAtTime(n.to, e)
    g.gain.setValueAtTime(0.0001, s)
    g.gain.exponentialRampToValueAtTime(VOL * (n.v ?? 1), s + 0.006)
    g.gain.exponentialRampToValueAtTime(0.0001, e)
    o.connect(g).connect(a.destination)
    o.start(s); o.stop(e + 0.02)
  }
}
