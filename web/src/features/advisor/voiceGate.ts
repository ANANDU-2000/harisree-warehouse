/** The gate between Google's voice and the speaker: sound is played only when its words passed the truth check.
 * Google sends the words of a sentence a little before their sound, so a true answer waits well under a second
 * and a wrong figure is stopped before it is heard. */
import { Facts } from './grounded'

type Verdict = 'ok' | 'bad' | 'wait'
/** Nobody speaks more letters than this in a second: sound beyond it belongs to words that have not come yet. */
const LETTERS_A_SECOND = 15
const seconds = (b64: string) => (b64.length * 3) / 4 / 48_000 // 24 kHz, 16 bit

export function createVoiceGate(facts: Facts, play: (b64: string) => void) {
  let held: string[] = [], words = '', shown = '', state: Verdict = 'wait', played = 0, stopped = false
  const release = () => { for (const a of held.splice(0)) { played += seconds(a); play(a) }; shown = words }
  return {
    /** The words that may be shown: only what passed. */
    shown: () => shown,
    /** A wrong answer is being held back until Google ends it. */
    stopped: () => stopped,
    holding: () => held.length > 0,
    sound(b64: string) {
      if (stopped) return
      held.push(b64)
      if (state === 'ok' && played + held.reduce((a, x) => a + seconds(x), 0) <= words.length / LETTERS_A_SECOND) release()
    },
    /** True = these words say something no result says. */
    text(t: string): boolean {
      if (stopped) return false
      words += t
      state = facts.check(words, false)
      if (state === 'ok') release()
      else if (state === 'bad') { stopped = true; held = [] }
      return state === 'bad'
    },
    /** The answer is complete. 'silent' = there was sound, but its words never came: it is not played. */
    end(): 'ok' | 'bad' | 'silent' {
      if (stopped) return 'ok' // told already
      if (!words.trim()) { const lost = held.length > 0; held = []; return lost ? 'silent' : 'ok' }
      if (facts.check(words) === 'ok') { state = 'ok'; release(); return 'ok' }
      held = []
      stopped = true
      return 'bad'
    },
    /** A new answer begins. */
    reset() { held = []; words = ''; shown = ''; state = 'wait'; played = 0; stopped = false },
  }
}
export type VoiceGate = ReturnType<typeof createVoiceGate>
