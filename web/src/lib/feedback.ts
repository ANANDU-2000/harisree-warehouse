/** Sound + vibration feedback (synthesized with WebAudio, no asset files). Muted from Settings; every call is best effort. */
export type FeedbackKind = 'scan' | 'success' | 'error' | 'alert'
const KEY = 'hx.sound.muted'
let ctx: AudioContext | null = null

export const isMuted = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export const setMuted = (m: boolean) => { try { localStorage.setItem(KEY, m ? '1' : '0') } catch { /* private mode */ } }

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
  try { navigator.vibrate?.(VIBE[kind]) } catch { /* unsupported */ }
  const a = audio()
  if (!a || a.state === 'closed') return
  const t0 = a.currentTime
  for (const tone of TONES[kind]) {
    const o = a.createOscillator(), g = a.createGain()
    const start = t0 + (tone.at ?? 0), end = start + tone.ms / 1000
    o.type = kind === 'error' ? 'square' : 'sine'
    o.frequency.value = tone.f
    g.gain.setValueAtTime(0.0001, start)
    g.gain.exponentialRampToValueAtTime(0.18, start + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, end)
    o.connect(g).connect(a.destination)
    o.start(start); o.stop(end + 0.02)
  }
}
