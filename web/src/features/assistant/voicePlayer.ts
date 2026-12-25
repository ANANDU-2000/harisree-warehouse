/** The one owner of the assistant's voice. Starting a reply always ends the one before it, so two voices can never overlap,
 *  and late events from an ended reply are ignored. */
import { encodeWav } from '@/lib/wav'

/** ended = played to the end; stopped = replaced, interrupted or paused; blocked = the browser needs a tap first; failed = no sound could be made. */
export type SpeakEnd = 'ended' | 'stopped' | 'blocked' | 'failed'

const START_TIMEOUT_MS = 6000
const toBase64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))

let voices = 0, quietSince = 0
/** Is the app's own voice heard now, or was it a moment ago? */
export const appSpeaking = () => voices > 0 || Date.now() - quietSince < 1200

export function createVoicePlayer(told: (on: boolean) => void) {
  let speaking = false
  const onSpeaking = (on: boolean) => {
    if (on !== speaking) { speaking = on; voices += on ? 1 : -1; if (!on) quietSince = Date.now() }
    told(on)
  }
  let el: HTMLAudioElement | null = null
  let settle: ((r: SpeakEnd) => void) | null = null
  let utterance: SpeechSynthesisUtterance | null = null // kept, or Chrome may drop it and never fire onend

  const element = () => (el ??= new Audio())
  const stop = () => {
    const done = settle
    settle = null
    if (el) { el.onplaying = el.onended = el.onpause = el.onerror = null; el.pause() }
    if (utterance) { utterance.onstart = utterance.onend = utterance.onerror = null; utterance = null }
    window.speechSynthesis?.cancel()
    if (done) { onSpeaking(false); done('stopped') }
  }

  /** Call from a tap: phones only allow later sound from an element that was started by a tap. */
  const unlock = () => {
    if (settle) return
    const a = element()
    a.src = `data:audio/wav;base64,${toBase64(encodeWav(new Float32Array(80), 8000))}`
    void Promise.resolve(a.play()).catch(() => undefined)
  }

  const speak = (text: string, audio?: { b64: string; mime?: string } | { url: string }): Promise<SpeakEnd> => {
    stop()
    return new Promise<SpeakEnd>((resolve) => {
      let timer = 0
      const mine = (r: SpeakEnd) => { window.clearTimeout(timer); resolve(r) }
      const finish = (r: SpeakEnd) => { if (settle !== mine) return; settle = null; onSpeaking(false); mine(r) }
      const started = () => { if (settle === mine) { window.clearTimeout(timer); onSpeaking(true) } }
      settle = mine
      if (audio) {
        const a = element()
        a.onplaying = started
        a.onended = () => finish('ended')
        a.onpause = () => { if (!a.ended) finish('stopped') } // browsers also send "pause" just before "ended"
        a.onerror = () => finish('failed')
        a.src = 'url' in audio ? audio.url : `data:${audio.mime || 'audio/wav'};base64,${audio.b64}`
        Promise.resolve(a.play()).catch((e: unknown) => finish((e as { name?: string } | null)?.name === 'NotAllowedError' ? 'blocked' : 'failed'))
        return
      }
      if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined' || !text.trim()) { finish('failed'); return }
      const u = new SpeechSynthesisUtterance(text)
      utterance = u
      u.lang = /[\u0D00-\u0D7F]/.test(text) ? 'ml-IN' : 'en-IN'
      u.onstart = started
      u.onend = () => finish('ended')
      u.onerror = (e) => finish(e.error === 'not-allowed' ? 'blocked' : 'failed')
      // Some devices have no voice for the language and never answer: do not wait for them forever.
      timer = window.setTimeout(() => { if (settle === mine) { window.speechSynthesis.cancel(); finish('failed') } }, START_TIMEOUT_MS)
      window.speechSynthesis.speak(u)
    })
  }

  return { speak, stop, unlock }
}
export type VoicePlayer = ReturnType<typeof createVoicePlayer>

/** Plays the live voice as it arrives (24 kHz, 16 bit), piece after piece. `clear` silences it at once when the person speaks. */
export function createStreamPlayer(onSpeaking: (on: boolean) => void) {
  const ctx = new AudioContext()
  const meter = ctx.createAnalyser()
  meter.fftSize = 512
  meter.connect(ctx.destination)
  const wave = new Float32Array(meter.fftSize)
  const playing = new Set<AudioBufferSourceNode>()
  let next = 0
  void ctx.resume()
  return {
    add(b64: string) {
      const raw = atob(b64), n = raw.length >> 1
      if (!n || ctx.state === 'closed') return
      const buf = ctx.createBuffer(1, n, 24000), out = buf.getChannelData(0)
      for (let i = 0; i < n; i++) { const v = raw.charCodeAt(i * 2) | (raw.charCodeAt(i * 2 + 1) << 8); out[i] = (v > 32767 ? v - 65536 : v) / 32768 }
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(meter)
      if (playing.size === 0) { next = Math.max(next, ctx.currentTime + 0.06); onSpeaking(true) }
      src.start(Math.max(next, ctx.currentTime))
      next = Math.max(next, ctx.currentTime) + buf.duration
      playing.add(src)
      src.onended = () => { playing.delete(src); if (playing.size === 0) onSpeaking(false) }
    },
    /** Seconds still to be heard. */
    left: () => (playing.size ? Math.max(0, next - ctx.currentTime) : 0),
    level() { meter.getFloatTimeDomainData(wave); return Math.sqrt(wave.reduce((a, v) => a + v * v, 0) / wave.length) },
    clear() {
      const was = playing.size > 0
      for (const s of playing) { s.onended = null; try { s.stop() } catch { /* not started yet */ } }
      playing.clear()
      next = 0
      if (was) onSpeaking(false)
    },
    close() { this.clear(); void ctx.close().catch(() => undefined) },
  }
}
export type StreamPlayer = ReturnType<typeof createStreamPlayer>
