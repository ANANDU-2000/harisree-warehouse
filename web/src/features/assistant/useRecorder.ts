/** The one owner of the microphone: only one recording can exist, and leaving the page always turns the mic off without sending. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { createEndpointer } from './endpointer'

export type Capture = { kind: 'audio'; blob: Blob } | { kind: 'silent' } | { kind: 'cancelled' } | { kind: 'error'; message: string }

const MAX_RECORD_MS = 30_000
const BARS = 21
const flat = () => Array<number>(BARS).fill(0)

type Session = { drop: 'cancelled' | 'silent' | null; rec?: MediaRecorder; close?: () => void }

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

  /** auto: finish by itself when the person stops talking. onOpen runs once the mic is really on. */
  const start = useCallback(async (o: { auto?: boolean; onOpen?: () => void } = {}): Promise<Capture> => {
    if (session.current) return { kind: 'cancelled' } // a second tap while the mic is opening or on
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
