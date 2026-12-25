/** The one owner of the microphone: only one recording can exist, and leaving the page always turns the mic off without sending. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { createEndpointer } from './endpointer'

export type Capture = { kind: 'audio'; blob: Blob } | { kind: 'silent' } | { kind: 'cancelled' } | { kind: 'error'; message: string }

const MAX_RECORD_MS = 30_000
const BARS = 21
const flat = () => Array<number>(BARS).fill(0)

type Session = { drop: 'cancelled' | 'silent' | null; rec?: MediaRecorder; close?: () => void }

/** The microphone while it only waits for "Hey Sri": whoever needs it takes it over, with no gap, or closes it. */
let lent: { off: () => void; take: (onAudio: Heard, onLost: () => void) => void } | null = null
type Heard = (pcm: ArrayBuffer, rms: number) => void
const giveBack = () => lent?.off()
/** Is a recording on? "Hey Sri" waits until it is over: never two microphones. */
export const useMic = create<{ recording: boolean }>(() => ({ recording: false }))

export function useRecorder() {
  const [recording, setRecording] = useState(false)
  const [level, setLevel] = useState<number[]>(flat)
  const [seconds, setSeconds] = useState(0)
  const session = useRef<Session | null>(null)

  const stop = useCallback(() => {
    const s = session.current
    if (s?.rec && s.rec.state !== 'inactive') s.rec.stop()
  }, [])
  const cancel = useCallback(() => {
    const s = session.current
    if (!s) return
    s.drop ??= 'cancelled'
    if (s.rec && s.rec.state !== 'inactive') s.rec.stop()
    else session.current = null // still waiting for the mic permission: the stream is closed as soon as it arrives
  }, [])
  useEffect(() => cancel, [cancel])
  const active = useCallback(() => session.current !== null, [])

  const record = useCallback(async (o: { auto?: boolean; onOpen?: () => void } = {}): Promise<Capture> => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') return { kind: 'error', message: 'Voice is not supported in this browser. Type your question instead.' }
    const s: Session = { drop: null }
    session.current = s
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
    } catch {
      if (session.current === s) session.current = null
      return s.drop ? { kind: 'cancelled' } : { kind: 'error', message: 'Microphone is blocked. Allow the microphone for this site, then try again.' }
    }
    const micOff = () => stream.getTracks().forEach((t) => t.stop())
    if (s.drop || session.current !== s) { micOff(); return { kind: 'cancelled' } }
    return new Promise<Capture>((resolve) => {
      const chunks: Blob[] = []
      let meterOff = () => {}
      let limit = 0
      const finish = (r: Capture) => {
        window.clearTimeout(limit)
        meterOff()
        micOff()
        if (session.current === s) session.current = null
        setRecording(false)
        setLevel(flat())
        resolve(r)
      }
      try {
        const rec = new MediaRecorder(stream)
        s.rec = rec
        rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
        rec.onstop = () => finish(s.drop ? { kind: s.drop } : chunks.length ? { kind: 'audio', blob: new Blob(chunks, { type: rec.mimeType || 'audio/webm' }) } : { kind: 'silent' })
        rec.start()
      } catch {
        finish({ kind: 'error', message: 'The microphone could not start. Close other apps that use it and try again.' })
        return
      }
      limit = window.setTimeout(stop, MAX_RECORD_MS)
      setSeconds(0)
      setRecording(true)
      o.onOpen?.()
      meterOff = startMeter(stream, setLevel, setSeconds, o.auto ? (v) => {
        if (v === 'silent') s.drop ??= 'silent'
        stop()
      } : undefined)
    })
  }, [stop])

  /** auto: finish by itself when the person stops talking. onOpen runs once the mic is really on. */
  const start = useCallback(async (o: { auto?: boolean; onOpen?: () => void } = {}): Promise<Capture> => {
    if (session.current) return { kind: 'cancelled' } // a second tap while the mic is opening or on
    giveBack()
    useMic.setState({ recording: true })
    try { return await record(o) } finally { useMic.setState({ recording: false }) }
  }, [record])

  return { recording, level, seconds, start, stop, cancel, active }
}

/** Reads the mic loudness locally so the bars follow the real voice, and tells `onEnd` when the person has finished. */
function startMeter(stream: MediaStream, setLevel: (v: number[]) => void, setSeconds: (n: number) => void, onEnd?: (v: 'done' | 'silent') => void): () => void {
  const began = Date.now()
  const tick = window.setInterval(() => setSeconds(Math.floor((Date.now() - began) / 1000)), 500)
  let raf = 0
  let ctx: AudioContext | null = null
  try {
    ctx = new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
    const src = ctx.createMediaStreamSource(stream)
    const bars = ctx.createAnalyser()
    bars.fftSize = 64
    const wave = ctx.createAnalyser()
    wave.fftSize = 1024
    src.connect(bars)
    src.connect(wave)
    const freq = new Uint8Array(bars.frequencyBinCount)
    const pcm = new Float32Array(wave.fftSize)
    const judge = onEnd ? createEndpointer() : null
    let last = 0
    let over = false
    const loop = (now: number) => {
      if (over) return
      raf = requestAnimationFrame(loop)
      if (now - last <= 50 || document.hidden) return
      last = now
      bars.getByteFrequencyData(freq)
      setLevel(Array.from({ length: BARS }, (_, i) => (freq[i % freq.length] ?? 0) / 255))
      if (!judge || ctx?.state !== 'running') return
      wave.getFloatTimeDomainData(pcm)
      const verdict = judge(Math.sqrt(pcm.reduce((sum, v) => sum + v * v, 0) / pcm.length), now)
      if (verdict !== 'wait') { over = true; onEnd?.(verdict) }
    }
    raf = requestAnimationFrame(loop)
  } catch { /* no meter: the words still say it is listening, and the button still sends */ }
  return () => {
    window.clearInterval(tick)
    cancelAnimationFrame(raf)
    void ctx?.close().catch(() => undefined)
  }
}

// ------------------------------------------------------------------ live talk: the mic as a stream

/** Turns the mic into 16 kHz, 16 bit pieces of 40 ms. Runs in its own audio thread, so a busy page never breaks the voice. */
const WORKLET = `registerProcessor('mic16', class extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.at = 0; this.sum = 0; this.n = 0; this.out = new Int16Array(640); this.k = 0; this.sq = 0 }
  process(inputs) {
    const x = inputs[0] && inputs[0][0]; if (!x) return true
    for (let i = 0; i < x.length; i++) {
      this.sum += x[i]; this.n++; this.at++
      if (this.at < this.step) continue
      this.at -= this.step
      const v = Math.max(-1, Math.min(1, this.sum / this.n)); this.sum = 0; this.n = 0
      this.sq += v * v; this.out[this.k++] = v < 0 ? v * 32768 : v * 32767
      if (this.k === 640) { const b = this.out.buffer; this.port.postMessage({ pcm: b, rms: Math.sqrt(this.sq / 640) }, [b]); this.out = new Int16Array(640); this.k = 0; this.sq = 0 }
    }
    return true
  }
})`
let streaming = false
/** Opens the mic for a live talk. Resolves with the way to switch it off, or an error to show. Only one can be open. */
export async function openMicStream(onAudio: Heard, onLost: () => void, o: { lend?: boolean } = {}): Promise<{ off: () => void } | { error: string }> {
  if (lent && !o.lend) { const l = lent; l.take(onAudio, onLost); return { off: l.off } }
  if (streaming) return { error: 'The microphone is already on.' }
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === 'undefined') return { error: 'Voice is not supported in this browser. Type your question instead.' }
  streaming = true
  let hear = onAudio, lost = onLost
  let stream: MediaStream | null = null
  let ctx: AudioContext | null = null
  const off = () => {
    if (!streaming) return
    streaming = false
    if (lent?.off === off) { lent = null; lost() }
    stream?.getTracks().forEach((t) => { t.onended = null; t.stop() })
    void ctx?.close().catch(() => undefined)
  }
  try {
    ctx = new AudioContext()
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
    try { await ctx.audioWorklet.addModule(url) } finally { URL.revokeObjectURL(url) }
    if (ctx.state === 'suspended') await Promise.race([ctx.resume(), new Promise((_, no) => setTimeout(() => no(new Error('no touch yet')), 4000))])
    const node = new AudioWorkletNode(ctx, 'mic16', { numberOfOutputs: 0 })
    node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => { if (streaming) hear(e.data.pcm, e.data.rms) }
    ctx.createMediaStreamSource(stream).connect(node)
    stream.getTracks().forEach((t) => { t.onended = () => { off(); lost() } })
    if (o.lend) {
      lent = { off, take: (a, l) => { lent = null; hear = a; lost = l } }
      return { off: () => { if (lent?.off === off) off() } } // once taken over, only the new owner can close it
    }
    return { off }
  } catch (e) {
    off()
    const blocked = (e as { name?: string } | null)?.name === 'NotAllowedError'
    return { error: blocked ? 'Microphone is blocked. Allow the microphone for this site, then try again.' : 'The microphone could not start. Close other apps that use it and try again.' }
  }
}
