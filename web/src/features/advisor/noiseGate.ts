/** Decides, piece by piece (40 ms), whether the microphone hears a person close to the phone.
 * It is asked only while the voice is speaking: then a door, a horn or a far voice must not cut it off, but a clear "stop" must. */
export interface Heard { rms: number; crossings: number }

const WINDOW = 8 // pieces looked at: 320 ms
const NEEDED = 6 // of them must sound like speech: about a quarter second
const HOLD = 18 // stays open this long after the last speech, so words are not cut in the middle
const MIN_RMS = 0.03 // quieter than this is not close to the phone
const OVER_NOISE = 3.5 // times louder than the shop itself

/** Share of samples where the sound crosses zero. Speech is in the middle; a rumble is low, a hiss is high. */
export function crossings(pcm: Int16Array): number {
  let n = 0
  for (let i = 1; i < pcm.length; i++) if ((pcm[i]! < 0) !== (pcm[i - 1]! < 0)) n++
  return pcm.length > 1 ? n / (pcm.length - 1) : 0
}

export function createGate() {
  let last: Heard[] = []
  let open = 0
  return {
    reset() { last = []; open = 0 },
    /** `floor` = how loud the shop is on its own. True = a person is speaking to the phone. */
    hears(h: Heard, floor: number): boolean {
      const loud = Math.max(MIN_RMS, floor * OVER_NOISE)
      const like = h.rms > loud && h.crossings > 0.015 && h.crossings < 0.35
      if (open > 0) { open = like ? HOLD : open - 1; if (!open) last = []; return open > 0 }
      last = [...last, like ? h : { rms: 0, crossings: 0 }].slice(-WINDOW)
      const said = last.filter((x) => x.rms > 0)
      if (said.length < NEEDED) return false
      // Speech goes up and down with its syllables. A horn or a machine stays level.
      const mean = said.reduce((a, x) => a + x.rms, 0) / said.length
      const swing = Math.sqrt(said.reduce((a, x) => a + (x.rms - mean) ** 2, 0) / said.length) / mean
      if (swing < 0.1) return false
      open = HOLD
      return true
    },
  }
}
