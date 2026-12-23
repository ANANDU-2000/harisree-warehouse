/** Decides, from the mic loudness only, when the person has finished talking. Runs on the device; nothing is sent for it. */
export type EndpointVerdict = 'wait' | 'done' | 'silent'

const SILENCE_MS = 1300 // a pause this long after speech means "finished"
const MIN_SPEECH_MS = 250 // shorter than this is a knock or a click
const NO_SPEECH_MS = 9000 // nobody spoke: stop listening instead of keeping the mic open
const QUIET = 0.012

export function createEndpointer() {
  let floor = 0.01 // room noise, learned slowly so a fan or a truck does not count as talking for long
  let peak = 0
  let start: number | null = null
  let last = 0
  let spoken = 0
  let lastLoud = 0
  return (rms: number, now: number): EndpointVerdict => {
    if (start === null) { start = now; last = now }
    const dt = Math.min(200, now - last)
    last = now
    peak = Math.max(rms, peak * 0.998)
    const loud = rms > Math.max(QUIET, floor * 2.5, peak * 0.2)
    floor += (rms - floor) * (rms < floor ? 0.3 : 0.005)
    if (loud) { spoken += dt; lastLoud = now }
    else if (spoken < MIN_SPEECH_MS && now - lastLoud > 600) spoken = 0
    if (spoken >= MIN_SPEECH_MS) return now - lastLoud >= SILENCE_MS ? 'done' : 'wait'
    return now - start >= NO_SPEECH_MS ? 'silent' : 'wait'
  }
}
