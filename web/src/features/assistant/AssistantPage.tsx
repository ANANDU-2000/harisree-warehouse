/** Harisree Assistant: chat over the backend agent (POST /agent/chat, NDJSON). Writes are only proposed; the user taps Confirm. */
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Bell, Bot, ChevronDown, Mic, Send, Sparkles, Square, Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ApiError, api, apiStream, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { currentPushEndpoint, enablePush, pushSupported } from '@/lib/push'
import { recordingToWav } from '@/lib/wav'
import { useLiveAlerts } from '@/realtime/useAlertWatcher'
import { Button, Chip, toast } from '@/ui'
import { PurchaseCard, type Card } from './PurchaseCard'
import { VoiceStatus, type VoiceState } from './VoiceStatus'

type AgentEvent =
  | { type: 'card'; tool: string; card: Card }
  | { type: 'tool'; tool: string }
  | { type: 'text'; text: string }
  | { type: 'transcript'; text: string }
  | { type: 'audio'; mime: string; b64: string }
  | { type: 'audio_failed' }
  | { type: 'timing'; stt_ms: number; agent_ms: number; tts_ms: number }
  | { type: 'confirm'; tool: string; summary: string; confirm_token: string }
  | { type: 'done' }

type Msg =
  | { id: number; role: 'user' | 'bot'; text: string; audio?: string }
  | { id: number; role: 'confirm'; summary: string; token: string; state: 'open' | 'busy' | 'done' | 'failed' | 'cancelled'; error?: string; anyway?: string }
  | { id: number; role: 'card'; card: Card; dismissed?: boolean }


const SUGGESTIONS = [
  'What is low on stock?',
  'Show recent purchases',
  'Add 20 pieces to AASHIRVAAD ATTA 1KG',
  'Which deliveries are pending?',
  'Total purchases this month',
]

type Lang = 'auto' | 'en' | 'ml'
const LANGS: { id: Lang; label: string; tts: string }[] = [
  { id: 'auto', label: 'Auto', tts: 'en-IN' },
  { id: 'en', label: 'English', tts: 'en-IN' },
  { id: 'ml', label: 'മലയാളം', tts: 'ml-IN' },
]
const LANG_KEY = 'harisree.assistant.lang'
const MAX_RECORD_MS = 30_000
const hasMalayalam = (t: string) => /[\u0D00-\u0D7F]/.test(t)

const TOOL_LABEL: Record<string, string> = {
  search_items: 'Searching items',
  stock_of: 'Checking stock',
  delivery_pipeline: 'Checking deliveries',
  purchase_summary: 'Totalling purchases',
  low_stock: 'Checking low stock',
  recent_purchases: 'Looking up purchases',
  create_purchase: 'Preparing the purchase',
  create_item: 'Preparing the item',
  record_physical_count: 'Preparing the count',
  adjust_stock: 'Preparing the stock change',
}

export default function AssistantPage() {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const [alertsOpen, setAlertsOpen] = useState(false)
  const [pushState, setPushState] = useState<'unknown' | 'off' | 'on'>('unknown')
  useEffect(() => {
    if (!pushSupported()) return
    void currentPushEndpoint().then((e) => setPushState(e && Notification.permission === 'granted' ? 'on' : 'off'))
  }, [])
  const turnOnPush = async () => {
    try { await enablePush(bid); setPushState('on'); toast.success('Phone alerts are on') } catch (e) { toast.error(e instanceof Error ? e.message : friendlyApiError(e)) }
  }
  const seenAlerts = useRef<Set<string> | null>(null)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [lang, setLang] = useState<Lang>(() => {
    const v = localStorage.getItem(LANG_KEY)
    return v === 'en' || v === 'ml' ? v : 'auto'
  })
  const [recording, setRecording] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [level, setLevel] = useState<number[]>(() => Array(21).fill(0))
  const [seconds, setSeconds] = useState(0)
  const meterRef = useRef<{ raf: number; tick: number; ctx: AudioContext } | null>(null)
  const recRef = useRef<{ rec: MediaRecorder; stream: MediaStream; timer: number } | null>(null)
  const playing = useRef<HTMLAudioElement | null>(null)
  const nextId = useRef(1)
  const endRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [msgs, status])
  useEffect(() => () => {
    abortRef.current?.abort()
    if (recRef.current) { window.clearTimeout(recRef.current.timer); recRef.current.stream.getTracks().forEach((t) => t.stop()) }
    playing.current?.pause()
    window.speechSynthesis?.cancel()
    stopMeter()
  }, [])
  const chooseLang = (l: Lang) => { setLang(l); localStorage.setItem(LANG_KEY, l) }

  /** Play the server's spoken answer; with none (voice not set up) fall back to the browser's own voice. */
  const stopSpeaking = () => {
    playing.current?.pause()
    window.speechSynthesis?.cancel()
    setSpeaking(false)
  }
  const speak = (text: string, audio?: string) => {
    stopSpeaking()
    if (audio) {
      const a = new Audio(`data:audio/wav;base64,${audio}`)
      playing.current = a
      a.onplaying = () => setSpeaking(true)
      a.onended = a.onpause = a.onerror = () => { if (playing.current === a) setSpeaking(false) }
      void a.play().catch(() => { setSpeaking(false); toast.info('Tap the speaker icon to hear the answer.') })
    } else if (window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(text)
      u.lang = hasMalayalam(text) ? 'ml-IN' : 'en-IN'
      u.onstart = () => setSpeaking(true)
      u.onend = u.onerror = () => setSpeaking(false)
      window.speechSynthesis.speak(u)
    }
  }

  /** Read the mic level locally (never sent anywhere) so the bars follow the user's real voice. */
  const stopMeter = () => {
    const m = meterRef.current
    if (!m) return
    cancelAnimationFrame(m.raf)
    window.clearInterval(m.tick)
    void m.ctx.close().catch(() => undefined)
    meterRef.current = null
    setLevel(Array(21).fill(0))
  }
  const startMeter = (stream: MediaStream) => {
    try {
      const ctx = new AudioContext()
      const an = ctx.createAnalyser()
      an.fftSize = 64
      ctx.createMediaStreamSource(stream).connect(an)
      const data = new Uint8Array(an.frequencyBinCount)
      const started = Date.now()
      let last = 0
      const loop = (now: number) => {
        if (now - last > 50 && !document.hidden) {
          last = now
          an.getByteFrequencyData(data)
          setLevel(Array.from({ length: 21 }, (_, i) => (data[i % data.length] ?? 0) / 255))
        }
        if (meterRef.current) meterRef.current.raf = requestAnimationFrame(loop)
      }
      meterRef.current = { raf: requestAnimationFrame(loop), tick: window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 500), ctx }
      setSeconds(0)
    } catch { /* no meter: the label still shows that it is listening */ }
  }

  /** The last few chat turns (text only) go with each message so the assistant remembers what it just asked. */
  const historyRef = useRef<{ role: 'user' | 'assistant'; content: string }[]>([])
  useEffect(() => {
    historyRef.current = msgs
      .filter((m): m is Extract<Msg, { text: string }> => m.role === 'user' || m.role === 'bot')
      .slice(-8)
      .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text.slice(0, 900) }))
  }, [msgs])

  type NewMsg = Msg extends infer M ? (M extends Msg ? Omit<M, 'id'> : never) : never
  const push = (m: NewMsg) => setMsgs((x) => [...x, { ...m, id: nextId.current++ } as Msg])

  const alerts = useLiveAlerts()
  const alertData = alerts.data
  useEffect(() => {
    if (!alertData) return
    const keys = [...alertData.low_stock.items.map((i) => `low:${i.id}:${i.out ? 'out' : 'low'}`), ...alertData.notifications.map((n) => `n:${n.id}`)]
    if (seenAlerts.current === null) { seenAlerts.current = new Set(keys); return }
    const fresh = keys.filter((k) => !seenAlerts.current!.has(k))
    keys.forEach((k) => seenAlerts.current!.add(k))
    if (!fresh.length) return
    const names = alertData.low_stock.items.filter((i) => fresh.includes(`low:${i.id}:${i.out ? 'out' : 'low'}`)).map((i) => (i.out ? `${i.name} (out of stock)` : i.name))
    const others = alertData.notifications.filter((n) => fresh.includes(`n:${n.id}`)).map((n) => n.title)
    setMsgs((x) => [...x, { id: nextId.current++, role: 'bot', text: `New alert: ${[...names, ...others].slice(0, 4).join(', ')}` }])
  }, [alertData])

  /** One agent turn (typed or spoken): both stream the same NDJSON events. */
  const runTurn = async (path: string, body: unknown, spoken: boolean) => {
    abortRef.current?.abort() // a new turn replaces one that is still waiting for its audio
    setBusy(true)
    setStatus(spoken ? 'Listening to your recording' : 'Thinking')
    const ctrl = new AbortController()
    abortRef.current = ctrl
    let lastBot = ''
    /** The text is on screen: the mic and the box are free again while the voice reply is still being made. */
    const unlock = () => { if (abortRef.current === ctrl) { setBusy(false); setStatus('') } }
    try {
      for await (const ev of apiStream<AgentEvent>(path, body, ctrl.signal)) {
        if (ev.type === 'tool') setStatus(TOOL_LABEL[ev.tool] ?? 'Working')
        else if (ev.type === 'transcript') { push({ role: 'user', text: ev.text }); setStatus('Thinking') }
        else if (ev.type === 'text') { lastBot = ev.text; push({ role: 'bot', text: ev.text }); unlock() }
        else if (ev.type === 'audio') {
          setMsgs((x) => { const i = x.map((m) => m.role).lastIndexOf('bot'); return i < 0 ? x : x.map((m, j) => (j === i && m.role === 'bot' ? { ...m, audio: ev.b64 } : m)) })
          speak(lastBot, ev.b64)
        }
        else if (ev.type === 'audio_failed') {
          // The server could not make the voice: read the answer with the phone's own voice and say so.
          toast.info("The assistant's voice is not available right now. Reading the answer with your phone's voice.")
          if (lastBot) speak(lastBot)
        }
        else if (ev.type === 'card') { push({ role: 'card', card: ev.card }); unlock() }
        else if (ev.type === 'confirm') { push({ role: 'confirm', summary: ev.summary, token: ev.confirm_token, state: 'open' }); unlock() }
      }
    } catch (e) {
      if (!ctrl.signal.aborted) push({ role: 'bot', text: friendlyApiError(e) })
    } finally {
      unlock()
    }
  }

  const send = async (raw: string) => {
    const message = raw.trim()
    if (!message || busy || !bid) return
    setText('')
    push({ role: 'user', text: message })
    await runTurn(bizPath(bid, '/agent/chat'), { message, history: historyRef.current }, false)
  }

  /** Copy a supplier's last purchase into a fresh card for today. No AI is involved. */
  const [repeatFor, setRepeatFor] = useState('')
  const repeatLast = async () => {
    const supplier = repeatFor.trim()
    if (!supplier || busy || !bid) return
    setBusy(true)
    setStatus('Finding the last purchase')
    try {
      const card = await api<Card>(bizPath(bid, '/agent/purchase-card/repeat'), { method: 'POST', body: { supplier } })
      push({ role: 'user', text: `Repeat the last purchase from ${supplier}` })
      push({ role: 'card', card })
      setRepeatFor('')
    } catch (e) {
      push({ role: 'bot', text: friendlyApiError(e) })
    } finally {
      setBusy(false)
      setStatus('')
    }
  }

  const sendVoice = async (blob: Blob) => {
    try {
      const wav = await recordingToWav(blob)
      const fd = new FormData()
      fd.append('audio', wav, 'speech.wav')
      fd.append('history', JSON.stringify(historyRef.current))
      await runTurn(`${bizPath(bid, '/agent/voice')}?lang=${lang}`, fd, true)
    } catch {
      push({ role: 'bot', text: 'I could not read that recording. Please try again.' })
    }
  }

  const stopRecording = () => {
    const r = recRef.current
    if (!r) return
    window.clearTimeout(r.timer)
    if (r.rec.state !== 'inactive') r.rec.stop()
  }

  const startRecording = async () => {
    if (busy || !bid || recRef.current) return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error('Voice is not supported in this browser. Type your question instead.')
      return
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      toast.error('Microphone is blocked. Allow the microphone for this site, then try again.')
      return
    }
    stopSpeaking()
    const chunks: Blob[] = []
    const rec = new MediaRecorder(stream)
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop())
      stopMeter()
      recRef.current = null
      setRecording(false)
      if (chunks.length) void sendVoice(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }))
    }
    recRef.current = { rec, stream, timer: window.setTimeout(stopRecording, MAX_RECORD_MS) }
    rec.start()
    startMeter(stream)
    setRecording(true)
  }

  const confirm = async (id: number, token: string) => {
    const patch = (p: Partial<Extract<Msg, { role: 'confirm' }>>) =>
      setMsgs((x) => x.map((m) => (m.id === id && m.role === 'confirm' ? { ...m, ...p } : m)))
    patch({ state: 'busy', error: undefined })
    try {
      const out = await api<{ result?: { note?: string } }>(bizPath(bid, '/agent/confirm'), { method: 'POST', body: { confirm_token: token } })
      patch({ state: 'done' })
      push({ role: 'bot', text: out?.result?.note ?? 'Done. Saved.' })
      void qc.invalidateQueries()
    } catch (e) {
      // A failed save returns a fresh token, so Try again works; a duplicate also offers Save anyway.
      const d = e instanceof ApiError && e.detail && typeof e.detail === 'object' ? (e.detail as { retry_token?: string; save_anyway_token?: string }) : null
      patch({ state: 'failed', error: friendlyApiError(e), ...(d?.retry_token ? { token: d.retry_token } : {}), anyway: d?.save_anyway_token })
    }
  }

  const voiceState: VoiceState = recording ? 'listening' : busy ? 'thinking' : speaking ? 'speaking' : 'idle'

  return (
    <div data-testid="assistant-page" className="flex h-[calc(100dvh-10rem)] min-h-96 flex-col md:h-[calc(100dvh-7rem)]">
      <header className="flex items-center gap-3 pb-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary-soft text-primary"><Bot className="size-6" /></span>
        <div className="min-w-0">
          <h1 className="truncate text-[1.375rem] font-bold text-text">Harisree Assistant</h1>
          <p className="text-sm text-muted">Type or speak in English or മലയാളം</p>
        </div>
      </header>

      {alertData && (alertData.low_stock.count > 0 || alertData.notifications.length > 0) && (
        <section className="mb-2 rounded-lg border border-warning bg-warning-bg" data-testid="assistant-alerts" aria-label="Live alerts">
          <button type="button" onClick={() => setAlertsOpen((v) => !v)} aria-expanded={alertsOpen} className="flex min-h-12 w-full items-center gap-2 px-3 text-left">
            <AlertTriangle className="size-5 shrink-0 text-warning" />
            <span className="flex-1 text-base font-semibold text-text">
              {alertData.low_stock.count > 0 ? `${alertData.low_stock.count} low on stock${alertData.low_stock.out_of_stock ? `, ${alertData.low_stock.out_of_stock} out` : ''}` : `${alertData.notifications.length} alerts`}
            </span>
            <ChevronDown className={`size-5 transition-transform ${alertsOpen ? 'rotate-180' : ''}`} />
          </button>
          {alertsOpen && (
            <ul className="max-h-56 space-y-1 overflow-y-auto px-3 pb-3">
              {alertData.low_stock.items.map((i) => (
                <li key={i.id} className="flex min-h-12 items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate text-text">{i.name} <span className="text-muted">{i.current_stock} / {i.reorder_level} {i.unit ?? ''}</span></span>
                  <Link to={`/purchase/new?items=${i.id}`} className="grid min-h-12 place-items-center px-2 font-semibold text-primary">Reorder</Link>
                </li>
              ))}
              {alertData.notifications.map((n) => (
                <li key={n.id} className="flex min-h-12 items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 text-text">{n.title}</span>
                  {n.action_route && <Link to={n.action_route} className="grid min-h-12 place-items-center px-2 font-semibold text-primary">Open</Link>}
                </li>
              ))}
              <li><button type="button" onClick={() => { setAlertsOpen(false); void send('What is low on stock and what should I reorder?') }} className="min-h-12 font-semibold text-primary">Ask the assistant</button></li>
            </ul>
          )}
        </section>
      )}

      {pushState === 'off' && (
        <button type="button" onClick={() => void turnOnPush()} data-testid="assistant-enable-push" className="mb-2 flex min-h-12 w-full items-center gap-2 rounded-lg border border-border bg-surface px-3 text-left text-base font-semibold text-primary">
          <Bell className="size-5 shrink-0" /> Turn on phone alerts for low stock
        </button>
      )}

      <div className="flex gap-2 pb-2" role="group" aria-label="Voice language">
        {LANGS.map((l) => <Chip key={l.id} selected={lang === l.id} onClick={() => chooseLang(l.id)}>{l.label}</Chip>)}
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pb-2" aria-live="polite" data-testid="assistant-thread">
        {msgs.length === 0 && (
          <div className="grid gap-2 pt-2">
            <p className="flex items-center gap-2 text-base text-muted"><Sparkles className="size-5" /> Try asking</p>
            {SUGGESTIONS.map((q) => (
              <button key={q} type="button" onClick={() => void send(q)} className="min-h-12 rounded-lg border border-border bg-surface px-4 py-3 text-left text-base font-medium text-text hover:bg-surface2">
                {q}
              </button>
            ))}
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => { e.preventDefault(); void repeatLast() }}
            >
              <input
                value={repeatFor}
                onChange={(e) => setRepeatFor(e.target.value)}
                placeholder="Supplier to repeat the last purchase for"
                aria-label="Supplier for repeat purchase"
                data-testid="assistant-repeat-supplier"
                className="min-h-12 min-w-0 flex-1 rounded-lg border border-border bg-surface px-4 text-base text-text"
              />
              <Button type="submit" variant="secondary" disabled={busy || !repeatFor.trim()} data-testid="assistant-repeat" className="min-h-12">Repeat last purchase</Button>
            </form>
          </div>
        )}
        {msgs.map((m) =>
          m.role === 'card' ? (
            m.dismissed ? (
              <p key={m.id} className="px-1 text-sm font-semibold text-muted">Cancelled. Nothing was saved.</p>
            ) : (
              <PurchaseCard
                key={m.id}
                bid={bid}
                initial={m.card}
                onSaved={(note) => push({ role: 'bot', text: note })}
                onDismiss={() => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, dismissed: true } as Msg : y)))}
              />
            )
          ) : m.role === 'confirm' ? (
            <div key={m.id} className="rounded-lg border border-primary bg-primary-soft p-4" data-testid="assistant-confirm">
              <p className="text-base font-semibold text-text">{m.summary}</p>
              <p className="pb-3 text-sm text-muted">Nothing changes until you confirm.</p>
              {m.error && <p role="alert" className="pb-3 text-sm font-semibold text-error" data-testid="assistant-confirm-error">{m.error}</p>}
              {m.state === 'done' ? <p className="font-semibold text-primary">Confirmed</p> : m.state === 'cancelled' ? <p className="font-semibold text-muted">Cancelled. Nothing was changed.</p> : (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, state: 'cancelled' } as Msg : y)))} disabled={m.state === 'busy'} className="min-h-12 flex-1">Cancel</Button>
                  {m.anyway && (
                    <Button variant="secondary" onClick={() => void confirm(m.id, m.anyway as string)} disabled={m.state === 'busy'} className="min-h-12 flex-1">Save anyway</Button>
                  )}
                  <Button onClick={() => void confirm(m.id, m.token)} disabled={m.state === 'busy'} className="min-h-12 flex-1">
                    {m.state === 'busy' ? 'Saving…' : m.state === 'failed' ? 'Try again' : 'Confirm'}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex items-end justify-start gap-1'}>
              <p className={`max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-4 py-3 text-base ${m.role === 'user' ? 'bg-primary text-white' : 'bg-surface2 text-text'}`}>{m.text}</p>
              {m.role === 'bot' && (
                <button type="button" aria-label="Read aloud" onClick={() => speak(m.text, m.audio)} className="grid size-12 shrink-0 place-items-center rounded-full text-muted hover:bg-surface2"><Volume2 className="size-5" /></button>
              )}
            </div>
          ),
        )}
        <VoiceStatus state={voiceState} level={level} seconds={seconds} step={status} onStop={stopSpeaking} />
        <div ref={endRef} />
      </div>

      <form
        className="flex items-end gap-2 border-t border-border bg-bg pt-3 pb-[env(safe-area-inset-bottom)]"
        onSubmit={(e) => { e.preventDefault(); void send(text) }}
      >
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text) } }}
          rows={1}
          maxLength={1000}
          placeholder="Ask the assistant…"
          aria-label="Message"
          className="max-h-32 min-h-12 flex-1 resize-none rounded-lg border border-border bg-surface px-4 py-3 text-base text-text"
        />
        <button
          type="button"
          onClick={() => (recording ? stopRecording() : void startRecording())}
          disabled={busy && !recording}
          aria-label={recording ? 'Stop recording' : 'Speak'}
          aria-pressed={recording}
          data-testid="assistant-mic"
          className={`grid size-12 shrink-0 place-items-center rounded-full border ${recording ? 'animate-pulse border-error bg-error text-white' : 'border-border bg-surface text-primary'} disabled:opacity-50`}
        >
          {recording ? <Square className="size-5" /> : <Mic className="size-5" />}
        </button>
        <button
          type="submit"
          disabled={busy || !text.trim()}
          aria-label="Send"
          data-testid="assistant-send"
          className="grid size-12 shrink-0 place-items-center rounded-full bg-primary text-white shadow-sm transition-opacity disabled:bg-surface2 disabled:text-primary disabled:opacity-60 disabled:ring-1 disabled:ring-border"
        >
          <Send className="size-5" aria-hidden />
        </button>
      </form>
    </div>
  )
}
