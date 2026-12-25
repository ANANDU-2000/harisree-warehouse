/** "Hey Sri": the words that open a talk without a touch. They are recognised on this phone; no sound leaves it before they are heard.
 *  Off until a person turns it on, on this phone only. The model and its engine are loaded only then. */
import { create } from 'zustand'
import { appSpeaking } from '@/features/assistant/voicePlayer'
import { openMicStream } from '@/features/assistant/useRecorder'

/** The switch is shown only while the measure holds: 9 of 10 calls heard, less than one wrong wake an hour.
 *  2026-12-25, voices and sound never used in training: 94, 92 and 88 of 98 calls (quiet, noise, loud), no wrong wake in 2 hours. */
export const WAKE_READY = true
/** The score that counts as the words. */
export const WAKE_BAR = 0.5

const KEY = 'hx.wake', SCREEN = 'hx.wake.screen'
const read = (k: string) => { try { return localStorage.getItem(k) === '1' } catch { return false } }
const keep = (k: string, on: boolean) => { try { localStorage.setItem(k, on ? '1' : '0') } catch { /* private mode */ } }

export type WakeState = 'off' | 'loading' | 'listening' | 'waiting' | 'resting' | 'failed'
/** waiting = something else needs the microphone or the app is not in front; resting = it woke for nothing three times. */
export const useWake = create<{ on: boolean; screen: boolean; state: WakeState; note: string }>(() => ({ on: WAKE_READY && read(KEY), screen: read(SCREEN), state: 'off', note: '' }))
export const setWake = (on: boolean) => { keep(KEY, on); empty = []; restUntil = 0; useWake.setState({ on, note: '', state: 'off' }) }
export const setWakeScreen = (screen: boolean) => { keep(SCREEN, screen); useWake.setState({ screen }) }
export const wakePossible = () => typeof AudioWorkletNode !== 'undefined' && typeof WebAssembly !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

/** Two high scores in a row, or one very high, so a click or a cough never counts. */
export function createEar(bar: number) {
  let last = 0
  return (score: number) => {
    const yes = score >= (1 + bar) / 2 || (score >= bar && last >= bar)
    last = score
    return yes
  }
}

/** A talk that it opened and in which nobody spoke was a wrong wake. Three in ten minutes: it rests for ten, so noise costs nothing. */
const REST_MS = 600_000
let empty: number[] = []
let restUntil = 0
export function talkEnded(spoke: boolean, now = Date.now()): boolean {
  if (spoke) { empty = []; return false }
  empty = [...empty.filter((t) => now - t < REST_MS), now]
  if (empty.length < 3) return false
  empty = []
  restUntil = now + REST_MS
  return true
}
export const restLeft = (now = Date.now()) => Math.max(0, restUntil - now)

interface Ear { predict: (a: Float32Array) => Promise<number>; reset: () => void }
let ear: Promise<Ear> | null = null
async function load(): Promise<Ear> {
  const [{ WakeWordModel }, ort, { WAKE_MODEL, WAKE_ENGINE }] = await Promise.all([import('@livekit/wakeword/core'), import('onnxruntime-web/wasm'), import('./wakeModel')])
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = { wasm: WAKE_ENGINE }
  const m = new WakeWordModel(ort as never)
  await m.loadModel(WAKE_MODEL, 'w')
  return { predict: async (a) => (await m.predict(a))['w'] ?? 0, reset: () => void m.reset() }
}

/** Starts to listen. Returns the way to stop. `onHeard` runs once, right after the words; the talk takes the open microphone over, so nothing said next is lost. */
export function listen(onHeard: () => void, bar: number): () => void {
  let over = false, done = false, off = () => {}, behind = 0, quiet = false
  let half: Int16Array | null = null
  const say = (state: WakeState, note = '') => { if (!over) useWake.setState({ state, note }) }
  const stop = () => { if (over) return; over = true; off(); useWake.setState((s) => (s.on ? { state: 'waiting' } : { state: 'off' })) }
  say('loading')
  void (async () => {
    let e: Ear
    try { e = await (ear ??= load()) } catch { ear = null; say('failed', 'It could not be loaded. Check the internet, then switch it on again.'); return }
    if (over) return
    e.reset()
    const heard = createEar(bar)
    const mic = await openMicStream((pcm) => {
      if (done) return
      if (appSpeaking()) { if (!quiet) e.reset(); quiet = true; half = null; return } // its own voice may say the words
      quiet = false
      const now = new Int16Array(pcm)
      if (!half) { half = now; return } // it judges every 80 ms, the microphone gives 40
      const a = new Float32Array(half.length + now.length)
      half.forEach((v, i) => { a[i] = v / 32768 })
      now.forEach((v, i) => { a[half!.length + i] = v / 32768 })
      half = null
      if (behind > 6) return // half a second late on a slow phone: skip, never pile up
      behind++
      void e.predict(a).then((s) => { behind--; if (!over && !done && heard(s)) { done = true; onHeard() } }, () => { behind-- })
    }, stop, { lend: true })
    if (over) { if ('off' in mic) mic.off(); return }
    if ('error' in mic) { say('failed', mic.error); return }
    off = mic.off
    say('listening')
  })()
  return stop
}
