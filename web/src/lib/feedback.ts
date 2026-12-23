/** Sound + vibration feedback (synthesized with WebAudio, no asset files). Muted from Settings; every call is best effort. */
export type FeedbackKind = 'scan' | 'success' | 'error' | 'alert'
const KEY = 'hx.sound.muted'
let ctx: AudioContext | null = null

export const isMuted = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export const setMuted = (m: boolean) => { try { localStorage.setItem(KEY, m ? '1' : '0') } catch { /* private mode */ } }
const VKEY = 'hx.sound.vibrate', LKEY = 'hx.sound.level'
export const vibrateOn = () => { try { return localStorage.getItem(VKEY) !== '0' } catch { return true } }
export const setVibrate = (on: boolean) => { try { localStorage.setItem(VKEY, on ? '1' : '0') } catch { /* private mode */ } }
export type SoundLevel = 'low' | 'medium' | 'high'
const GAIN: Record<SoundLevel, number> = { low: 0.07, medium: 0.18, high: 0.4 }
export const soundLevel = (): SoundLevel => { try { const v = localStorage.getItem(LKEY); return v === 'low' || v === 'high' ? v : 'medium' } catch { return 'medium' } }
export const setSoundLevel = (l: SoundLevel) => { try { localStorage.setItem(LKEY, l) } catch { /* private mode */ } }

/** While the assistant listens or talks, beeps would end up in the recording or over the reply. Vibration still works. */
let held = false
export const holdSounds = (on: boolean) => { held = on }
export const soundsHeld = () => held

const TONES: Record<FeedbackKind, { f: number; ms: number; at?: number }[]> = {
  scan: [{ f: 1568, ms: 70 }],
  success: [{ f: 880, ms: 70 }, { f: 1175, ms: 110, at: 0.08 }],
  error: [{ f: 220, ms: 160 }, { f: 165, ms: 220, at: 0.18 }],
  alert: [{ f: 988, ms: 90 }, { f: 784, ms: 90, at: 0.12 }, { f: 988, ms: 120, at: 0.24 }],
}
const VIBE: Record<FeedbackKind, number | number[]> = { scan: 40, success: [30, 40, 30], error: [120, 60, 120], alert: [80, 60, 80, 60, 80] }

function audio(): AudioContext | null {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    ctx ??= new AC()
    if (ctx.state === 'suspended') void ctx.resume()
    return ctx
  } catch { return null }
}

export function feedback(kind: FeedbackKind) {
  if (isMuted()) return
  if (vibrateOn()) { try { navigator.vibrate?.(VIBE[kind]) } catch { /* unsupported */ } }
  if (held) return
  const a = audio()
  if (!a || a.state === 'closed') return
  const t0 = a.currentTime
  for (const tone of TONES[kind]) {
    const o = a.createOscillator(), g = a.createGain()
    const start = t0 + (tone.at ?? 0), end = start + tone.ms / 1000
    o.type = kind === 'error' ? 'square' : 'sine'
    o.frequency.value = tone.f
    g.gain.setValueAtTime(0.0001, start)
    g.gain.exponentialRampToValueAtTime(GAIN[soundLevel()], start + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, end)
    o.connect(g).connect(a.destination)
    o.start(start); o.stop(end + 0.02)
  }
}
