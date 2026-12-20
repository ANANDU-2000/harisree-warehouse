/** Voice input helpers: browsers record WebM/MP4, but Gemini speech-to-text only takes WAV/MP3/OGG/FLAC,
 *  so the recording is decoded, resampled to 16 kHz mono and re-encoded as 16-bit WAV before upload. */

export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)) }
  str(0, 'RIFF'); out.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true)
  out.setUint32(24, sampleRate, true); out.setUint32(28, sampleRate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true)
  str(36, 'data'); out.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]!))
    out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true)
  }
  return new Uint8Array(out.buffer)
}

const TARGET_RATE = 16000

/** Recorded blob -> 16 kHz mono WAV blob. Throws if the browser cannot decode the recording. */
export async function recordingToWav(blob: Blob): Promise<Blob> {
  const ctx = new AudioContext()
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer())
    const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE))
    const off = new OfflineAudioContext(1, frames, TARGET_RATE)
    const src = off.createBufferSource()
    src.buffer = decoded
    src.connect(off.destination) // channel mixdown to mono happens here
    src.start()
    const rendered = await off.startRendering()
    return new Blob([encodeWav(rendered.getChannelData(0), TARGET_RATE) as BlobPart], { type: 'audio/wav' })
  } finally {
    void ctx.close()
  }
}
