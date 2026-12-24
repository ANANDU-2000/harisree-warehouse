/** The live talk: browser to Google with a one-time key, every tool through our own server.
 * One store for the whole app, so a talk goes on when the page changes. The form on the screen and the voice share one draft:
 * the server fills it, checks it, words the read-back and gives the code that a spoken yes needs. */
import { create } from 'zustand'
import { ApiError, api, bizPath } from '@/api/client'
import { queryClient } from '@/app/queryClient'
import { holdSounds } from '@/lib/feedback'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { draftOf, type Card, type Draft } from '@/features/assistant/purchaseDraft'
import { malayalamNumber, malayalamNumbers } from './malayalamNumber'
import type { Report } from '@/features/assistant/ReportBlocks'
import { openMicStream } from '@/features/assistant/useRecorder'
import { createStreamPlayer, type StreamPlayer } from '@/features/assistant/voicePlayer'

export type TalkPhase = 'off' | 'starting' | 'listening' | 'thinking' | 'speaking'
export interface CountForm { item_id: string; item: string; qty: number; unit: string; was: number; tap_code: string; needsTap?: string }
export interface Screen { page: string; route: string; facts?: string[]; form?: Record<string, unknown> }
export type LogEntry = { role: 'user' | 'bot'; text: string } | { role: 'report'; report: Report }

interface Tell { read_back?: { en: string; ml: string }; needs_tap?: string; [k: string]: unknown }
interface State {
  phase: TalkPhase
  /** The panel is on the screen (the talk itself may be over while a form still waits). */
  open: boolean
  level: number
  heard: string
  reply: string
  card: Card | null
  needsTap: string
  count: CountForm | null
  report: Report | null
  saved: { text: string; undo?: string; until: number } | null
  secondsLeft: number | null
  note: string
  /** What was said, for the chat page to keep. */
  log: LogEntry[]
}
const IDLE: State = { phase: 'off', open: false, level: 0, heard: '', reply: '', card: null, needsTap: '', count: null, report: null, saved: null, secondsLeft: null, note: '', log: [] }
export const useTalk = create<State>(() => IDLE)
const set = useTalk.setState
const get = useTalk.getState

const SILENCE_MS = 9_000
const SILENCE_WITH_FORM_MS = 25_000 // time to look at the form before answering
const NOISE_CAP_MS = 30_000 // shop noise alone keeps the talk open no longer than this
const READ_TAIL_S = 2.5 // a yes over the last words of the read-back ("shall I save it?") still counts

interface Session {
  bid: string; ws: WebSocket; player: StreamPlayer; mic?: { off: () => void }; id: string; timers: number[]
  ready: boolean; active: number; heardAt: number; floor: number
  turn: string; replied: boolean; busy: number; made: boolean
  code: string | null; read: boolean; leaving: boolean; skip: boolean
}
let now: Session | null = null
let attempt = 0
let starting = false
const KNOWN = 'hx.live.ok'
let liveKnown = (() => { try { return localStorage.getItem(KNOWN) === '1' } catch { return false } })() // live worked here before: the mic and the key can be asked for together

const addLog = (e: LogEntry) => set((s) => ({ log: [...s.log.slice(-40), e] }))
const send = (s: Session, msg: unknown) => { if (s.ws.readyState === WebSocket.OPEN) s.ws.send(JSON.stringify(msg)) }
const b64 = (buf: ArrayBuffer) => { const b = new Uint8Array(buf); let t = ''; for (let i = 0; i < b.length; i += 1024) t += String.fromCharCode(...b.subarray(i, i + 1024)); return btoa(t) }
const post = <T,>(bid: string, path: string, body: unknown) => api<T>(bizPath(bid, `/agent/${path}`), { method: 'POST', body })
const detail = (e: unknown) => (e instanceof ApiError && e.detail && typeof e.detail === 'object' ? (e.detail as { code?: string; message?: string; needs_tap?: boolean }) : null)

/** 'live' = talking now. 'fallback' = not possible here, use record-and-send. 'no' = the reason is already shown in `note`. */
export async function startTalk(bid: string, screen: Screen): Promise<'live' | 'fallback' | 'no'> {
  if (now || starting) return 'live'
  starting = true
  try { return await begin(bid, screen) } finally { starting = false }
}
async function begin(bid: string, screen: Screen): Promise<'live' | 'fallback' | 'no'> {
  const mine = ++attempt
  const early: [ArrayBuffer, number][] = [] // said while still connecting: sent as soon as the line is open
  const player = createStreamPlayer((on) => { if (now?.player === player) onVoice(now, on) }) // made in the tap, or phones keep it silent
  set((s) => ({ ...IDLE, log: s.log, card: s.card, needsTap: s.needsTap, count: s.count, phase: 'starting', open: liveKnown }))
  let mic: Awaited<ReturnType<typeof openMicStream>> | undefined
  const fail = (r: 'fallback' | 'no', note = '') => {
    if (mic && 'off' in mic) mic.off()
    player.close()
    if (mine === attempt) { set({ phase: 'off', open: r === 'no' && !!(get().card || get().count), note }); holdSounds(false) }
    return r
  }
  holdSounds(true)
  let s: Session | null = null
  const openMic = () => openMicStream((pcm, rms) => {
    if (s?.ready && now === s) return onMic(s, pcm, rms)
    if (mine !== attempt) return
    early.push([pcm, rms])
    if (early.length > 250) early.shift() // 10 seconds
    if (get().phase !== 'off') set({ phase: 'listening', level: Math.min(1, rms * 9) })
  }, () => endTalk('The microphone was switched off. Tap the circle to talk again.'))
  const micSoon = liveKnown ? openMic() : null
  let key: { on: boolean; token: string; url: string; model: string; session_id: string; seconds_left: number }
  try {
    key = await post(bid, 'live-token', { screen })
  } catch (e) {
    mic = await micSoon ?? undefined
    return detail(e)?.code === 'live_limit' ? fail('no', detail(e)!.message ?? '') : fail('fallback')
  }
  mic = await (micSoon ?? (key.on ? openMic() : undefined))
  if (mine !== attempt) return fail('no')
  if (!key.on) return fail('fallback')
  if (!mic || 'error' in mic) return fail('no', mic && 'error' in mic ? mic.error : '')
  set({ open: true, secondsLeft: key.seconds_left })
  const ws = new WebSocket(`${key.url}?access_token=${encodeURIComponent(key.token)}`)
  ws.binaryType = 'arraybuffer'
  s = { bid, ws, player, mic, id: key.session_id, timers: [], ready: false, active: Date.now(), heardAt: Date.now(), floor: 0.01, turn: '', replied: false, busy: 0, made: false, code: null, read: false, leaving: false, skip: false }
  const it = s
  now = it
  let connected = false
  const ok = await new Promise<boolean>((resolve) => {
    const t = window.setTimeout(() => resolve(false), 8000)
    ws.onopen = () => send(it, { setup: { model: key.model } })
    ws.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
      let m: ServerMsg
      try { m = JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data)) as ServerMsg } catch { return }
      if (m.setupComplete) { window.clearTimeout(t); connected = true; resolve(true) } else if (now === it) void onServer(it, m)
    }
    ws.onclose = ws.onerror = () => {
      window.clearTimeout(t)
      if (connected && now === it) endTalk('The connection was lost. Tap the circle to talk again.')
      resolve(false)
    }
  })
  if (now !== it) return 'no' // ended while connecting
  if (!ok) { now = null; ws.close(); void post(bid, 'live-beat', { session_id: it.id }).catch(() => undefined); return fail('fallback') }
  liveKnown = true
  try { localStorage.setItem(KNOWN, '1') } catch { /* private mode */ }
  it.active = it.heardAt = Date.now()
  if (get().card) await refill(it) // a form was waiting: give the voice what is on it, and a fresh code
  it.ready = true
  for (const [pcm, rms] of early.splice(0)) onMic(it, pcm, rms)
  if (get().phase === 'starting') set({ phase: 'listening' })
  it.timers.push(
    window.setInterval(() => tick(it), 250),
    window.setInterval(() => void post<{ seconds_left: number }>(bid, 'live-beat', { session_id: it.id }).then((r) => { if (now === it) set({ secondsLeft: r.seconds_left }) }).catch(() => undefined), 30_000),
    window.setInterval(() => set((x) => ({ secondsLeft: x.secondsLeft == null ? null : Math.max(0, x.secondsLeft - 1) })), 1000),
  )
  return 'live'
}

/** Everything off. A form that is not saved yet stays on the screen. */
export function endTalk(note = '') {
  attempt++
  const s = now
  now = null
  if (s) {
    s.timers.forEach((t) => window.clearInterval(t))
    s.mic?.off()
    s.player.close()
    s.ws.onclose = s.ws.onerror = null
    s.ws.close()
    void post(s.bid, 'live-beat', { session_id: s.id }).catch(() => undefined)
  }
  holdSounds(false)
  flushTurn(s)
  set((x) => ({ phase: 'off', level: 0, note, open: !!(x.card || x.count || x.saved || note) && x.open }))
}
/** Close the panel. Unsaved forms are dropped. */
export function closePanel() { endTalk(); set((s) => ({ ...IDLE, log: s.log })) }
export const clearLog = () => set({ log: [] })

if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden && now) endTalk('Stopped, because the app was not in front. Tap the circle to talk again.') })

function flushTurn(s: Session | null) {
  const { heard, reply } = get()
  if (!s || s.made) return
  if (heard.trim()) addLog({ role: 'user', text: heard.trim() })
  if (reply.trim()) addLog({ role: 'bot', text: reply.trim() })
  s.made = true
}

function onMic(s: Session, pcm: ArrayBuffer, rms: number) {
  s.floor += (rms - s.floor) * (rms < s.floor ? 0.3 : 0.005)
  if (rms > Math.max(0.012, s.floor * 2.5) && Date.now() - s.heardAt < NOISE_CAP_MS) s.active = Date.now()
  if (s.ready) send(s, { realtimeInput: { audio: { data: b64(pcm), mimeType: 'audio/pcm;rate=16000' } } })
  if (get().phase === 'listening') set({ level: Math.min(1, rms * 9) })
}
function onVoice(s: Session, on: boolean) {
  s.active = Date.now()
  if (on) set({ phase: 'speaking' })
  else if (get().phase === 'speaking') set({ phase: s.busy ? 'thinking' : 'listening', level: 0 })
}
function tick(s: Session) {
  if (now !== s) return
  const { phase, secondsLeft, card, count } = get()
  if (phase === 'speaking') { s.active = Date.now(); set({ level: Math.min(1, s.player.level() * 5) }) }
  if (secondsLeft === 0) return endTalk('Your live voice time for today is used. You can still type.')
  if (s.leaving && s.player.left() === 0) return closePanel()
  if (!s.busy && Date.now() - s.active > (card || count ? SILENCE_WITH_FORM_MS : SILENCE_MS)) endTalk(card || count ? 'I stopped listening. Tap the circle to go on.' : '')
}

interface ServerMsg {
  setupComplete?: unknown
  serverContent?: {
    modelTurn?: { parts?: { inlineData?: { data: string } }[] }
    inputTranscription?: { text?: string }; outputTranscription?: { text?: string }
    interrupted?: boolean; generationComplete?: boolean; turnComplete?: boolean
  }
  toolCall?: { functionCalls?: { id: string; name: string; args?: Record<string, unknown> }[] }
}

async function onServer(s: Session, m: ServerMsg) {
  const c = m.serverContent
  if (c) {
    s.active = Date.now()
    if (c.interrupted) {
      if (s.code && s.replied && s.player.left() < READ_TAIL_S) s.read = true
      s.player.clear()
    }
    if (c.inputTranscription?.text) {
      if (s.replied) { flushTurn(s); s.replied = false; s.made = false; s.turn = ''; set({ heard: '', reply: '', note: '', saved: null }) }
      s.turn += c.inputTranscription.text
      s.heardAt = Date.now()
      set({ heard: s.turn.trim() })
    }
    for (const p of c.modelTurn?.parts ?? []) if (p.inlineData?.data && !s.skip) { s.replied = true; s.player.add(p.inlineData.data) }
    if (c.outputTranscription?.text) { s.replied = true; set((x) => ({ reply: x.reply + c.outputTranscription!.text! })) }
    if (c.turnComplete && s.code && s.replied && !s.skip) {
      // Read to the end only once it has been heard, not once it has been made.
      const code = s.code
      window.setTimeout(() => { if (now === s && s.code === code) s.read = true }, Math.max(0, (s.player.left() - READ_TAIL_S) * 1000))
    }
    if (c.turnComplete || c.interrupted) s.skip = false
  }
  const calls = m.toolCall?.functionCalls ?? []
  if (!calls.length) return
  s.busy++
  if (get().phase !== 'speaking') set({ phase: 'thinking', level: 0 })
  const answers = []
  for (const f of calls) answers.push({ id: f.id, name: f.name, response: inOneLanguage(await runTool(s, f.name, f.args ?? {}), s.turn) as Record<string, unknown> }) // one after the other: the form is shared
  s.busy--
  s.active = Date.now()
  if (now !== s) return
  send(s, { toolResponse: { functionResponses: answers } })
  if (get().phase === 'thinking' && !s.busy) set({ phase: 'listening' })
}

interface FormReply { card: Card; tell: Tell; code?: string }
async function fill(s: Session, draft: Draft | Record<string, never>, said: Record<string, unknown>): Promise<Tell> {
  s.code = null
  s.read = false
  const r = await post<FormReply>(s.bid, 'live/purchase', { draft, said })
  if (now !== s) return r.tell
  s.code = r.code ?? null
  set({ card: r.card, needsTap: r.tell.needs_tap ?? '', count: null, report: null, saved: null, open: true })
  return r.tell
}
async function refill(s: Session) {
  const card = get().card
  if (!card) return
  try { const tell = await fill(s, draftOf(card), {}); send(s, { realtimeInput: { text: `[The form on the screen now, changed by hand. Say read_back or ask for what is missing.] ${JSON.stringify(tell)}` } }) } catch { /* the form shows its own problem */ }
}

/** The server words things in English and Malayalam. The voice gets only the language that was just spoken, so it cannot pick the wrong one. */
export function inOneLanguage(v: unknown, heard: string): unknown {
  if (!heard.trim()) return v
  const ml = /[\u0d00-\u0d7f]/.test(heard)
  if (typeof v === 'number') return (ml && malayalamNumber(v)) || v
  if (!v || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map((x) => inOneLanguage(x, heard))
  const o = v as Record<string, unknown>
  if (typeof o.en === 'string' && typeof o.ml === 'string') return ml ? malayalamNumbers(o.ml) : o.en
  return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, inOneLanguage(x, heard)]))
}

async function runTool(s: Session, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  try {
    if (name === 'report') {
      const { result } = await post<{ result: Report }>(s.bid, 'tools/report/call', { args })
      set({ report: result, open: true })
      addLogReport(s, result)
      return { say: result.say, metrics: result.metrics, rows: (result.rows ?? []).slice(0, 5).map((r) => ({ name: r.title, value: r.value, unit: r.unit, note: r.sub })), bills: (result.bills ?? []).slice(0, 4).map((r) => ({ supplier: r.title, total: r.value, note: r.sub })) }
    }
    if (name === 'purchase_form') return { ...(await fill(s, get().card && !args.start_new ? draftOf(get().card!) : {}, args)) }
    if (name === 'count_stock') {
      s.code = null
      s.read = false
      const r = await post<{ count: Omit<CountForm, 'tap_code'> | null; tell: Tell; code: string | null; tap_code?: string }>(s.bid, 'live/count', args)
      s.code = r.code ?? null
      if (r.count) set({ count: { ...r.count, tap_code: r.tap_code!, needsTap: r.tell.needs_tap }, card: null, report: null, saved: null, open: true })
      return r.tell
    }
    if (name === 'save_now') return await saveBySpokenYes(s)
    if (name === 'close_form') { s.code = null; set({ card: null, count: null, needsTap: '' }); return { closed: true } }
    if (name === 'end_talk') { s.leaving = true; return { ok: true } }
    return { error: 'That is not possible by voice.' }
  } catch (e) {
    return { error: detail(e)?.message ?? friendlyApiError(e) }
  }
}
function addLogReport(s: Session, report: Report) { flushTurn(s); addLog({ role: 'report', report }) }

async function saveBySpokenYes(s: Session): Promise<Record<string, unknown>> {
  const { card } = get()
  if (!s.turn.trim()) await new Promise((r) => setTimeout(r, 700)) // the words can arrive just after the call
  const again = async (message: string) => {
    if (!get().card) return { saved: false, message }
    return { saved: false, message, ...(await fill(s, draftOf(get().card!), {})) }
  }
  if (!s.code || !s.read) return again('Not saved. Read the details completely first, then wait for a yes.')
  const code = s.code
  s.code = null
  s.read = false
  try {
    const r = await post<SaveReply>(s.bid, 'live/yes', { code, heard: s.turn.slice(-400), draft: card ? draftOf(card) : null })
    onSaved(r)
    return { saved: true, say: r.say }
  } catch (e) {
    const d = detail(e)
    if (d?.needs_tap) { set({ needsTap: d.message ?? 'Please check the form, then press Save.' }); return { saved: false, message: d.message, needs_tap: true } }
    if (d?.code === 'not_a_yes' && !card) return { saved: false, message: d.message }
    return again(d?.message ?? friendlyApiError(e))
  }
}

interface SaveReply { say: { en: string; ml: string }; undo_code?: string }
function onSaved(r: SaveReply) {
  set({ card: null, count: null, needsTap: '', saved: { text: r.say.en, undo: r.undo_code, until: Date.now() + 10_000 } })
  void queryClient.invalidateQueries()
}

// ------------------------------------------------------------------ the screen's own buttons

/** A field was changed by hand. Same draft as the voice, so they cannot disagree. */
export async function editForm(bid: string, draft: Draft): Promise<void> {
  if (now) { const tell = await fill(now, draft, {}); if (now) send(now, { realtimeInput: { text: `[The person changed the form by hand. It now says:] ${JSON.stringify(tell)}` } }); return }
  const card = await post<Card>(bid, 'purchase-card', draft)
  set({ card })
}
/** Saved with the button: nothing is left for a spoken yes. */
export function savedByTap(text: string) {
  if (now) { now.code = null; send(now, { realtimeInput: { text: '[The person pressed Save on the screen. It is saved.]' } }) }
  set({ card: null, needsTap: '', saved: { text, until: Date.now() + 10_000 } })
}
export async function saveCountByTap(bid: string, c: CountForm) {
  if (now) now.code = null
  onSaved(await post<SaveReply>(bid, 'live/tap', { code: c.tap_code }))
}
export async function undoSaved(bid: string, code: string) {
  await post(bid, 'live/undo', { code })
  set({ saved: { text: 'Taken back. The purchase was not kept.', until: Date.now() + 4000 } })
  void queryClient.invalidateQueries()
}
/** Tap on the circle while it talks: stop talking and listen. */
export function hush() { if (now) { now.skip = true; now.player.clear(); set({ phase: 'listening' }) } }
