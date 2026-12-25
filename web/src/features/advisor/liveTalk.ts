/** The live talk: browser to Google with a one-time key, every tool through our own server.
 * One store for the whole app, so a talk goes on when the page changes. The form on the screen and the voice share one draft:
 * the server fills it, checks it, words the read-back and gives the code that a spoken yes needs. */
import { create } from 'zustand'
import { ApiError, api, bizPath } from '@/api/client'
import { queryClient } from '@/app/queryClient'
import { holdSounds } from '@/lib/feedback'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { draftOf, type Card, type Draft } from '@/features/assistant/purchaseDraft'
import type { ChangeCardData } from '@/features/assistant/ChangeCard'
import { itemDraftOf, type ItemCardData, type ItemDraft, type SavedItem } from '@/features/assistant/itemDraft'
import { readPhotos, withSaved, type PhotoStep } from '@/features/assistant/photo'
import { createGate, crossings } from './noiseGate'
import { did } from './actions'
import { Facts } from './grounded'
import { createVoiceGate, type VoiceGate } from './voiceGate'
import { screenNow, type Screen } from './screenFacts'
import { malayalamNumber, malayalamNumbers } from './malayalamNumber'
import { fromPage, hasContent, toPage, voiceKnowsAll } from '@/features/purchase/wizard/fromCard'
import { draftNow, pageOpen, setDraft, usePageForm, useWizardDraft } from '@/features/purchase/wizard/store'
import { useGuide } from '@/features/guide/guide'
import type { Report } from '@/features/assistant/ReportBlocks'
import { openMicStream } from '@/features/assistant/useRecorder'
import { createStreamPlayer, type StreamPlayer } from '@/features/assistant/voicePlayer'

export type TalkPhase = 'off' | 'starting' | 'listening' | 'thinking' | 'speaking'
export interface CountForm { item_id: string; item: string; qty: number; unit: string; was: number; tap_code: string; needsTap?: string }
export type LogEntry = { role: 'user' | 'bot'; text: string } | { role: 'report'; report: Report }

interface Tell { read_back?: { en: string; ml: string }; needs_tap?: string; [k: string]: unknown }
type Named = 'supplier' | 'broker' | 'item'
interface State {
  phase: TalkPhase
  /** The panel is on the screen (the talk itself may be over while a form still waits). */
  open: boolean
  level: number
  heard: string
  reply: string
  card: Card | null
  /** new items for the catalog */
  items: ItemCardData | null
  /** supplier, broker, category, item edit, goods, damage, payment, bill */
  change: ChangeCardData | null
  /** A purchase that waits while a new supplier, broker or item is made. It comes back by itself, with the new name on it. */
  waiting: { card: Card; what: Named | null; name: string } | null
  /** forms from a photo that wait for their turn */
  queue: PhotoStep[]
  reading: boolean
  needsTap: string
  count: CountForm | null
  report: Report | null
  saved: { text: string; undo?: string; until: number } | null
  secondsLeft: number | null
  note: string
  /** Goes up when words (not a hand) changed the purchase: a phone then shows that step of the page. */
  spoken: number
  /** a spoken yes is being saved right now */
  savingByVoice: boolean
  /** The microphone is heard only while the button is pressed: for a noisy shop. */
  hold: boolean
  held: boolean
  /** The voice was cut off twice by noise: offer the button. */
  offerHold: boolean
  /** What was said, for the chat page to keep. */
  log: LogEntry[]
}
const IDLE: State = { phase: 'off', open: false, level: 0, heard: '', reply: '', card: null, items: null, change: null, waiting: null, queue: [], reading: false, needsTap: '', count: null, report: null, saved: null, secondsLeft: null, note: '', spoken: 0, savingByVoice: false, hold: false, held: false, offerHold: false, log: [] }
export const useTalk = create<State>(() => IDLE)
const set = useTalk.setState
const get = useTalk.getState

const HOLD_KEY = 'hx.live.hold'
const holdWanted = () => { try { return localStorage.getItem(HOLD_KEY) === '1' } catch { return false } }
const SILENCE_MS = 20_000
const SILENCE_WITH_FORM_MS = 40_000 // time to look at the form before answering
const NO_WORDS_MS = 2_200 // cut off, and nobody's words came: it was only noise
const TRIES = [0, 1500, 4000] // a lost connection is opened again this often
const NOISE_CAP_MS = 40_000 // shop noise alone keeps the talk open no longer than this
const READ_TAIL_S = 2.5 // a yes over the last words of the read-back ("shall I save it?") still counts

/** What Google says was used, added up over the talk. */
interface Used { text_in: number; audio_in: number; text_out: number; audio_out: number }
interface Key { on: boolean; token: string; url: string; model: string; session_id: string; seconds_left: number; facts?: unknown }
interface OpenPage { page: Record<string, unknown>; facts: unknown }
interface Session {
  bid: string; ws: WebSocket; player: StreamPlayer; mic?: { off: () => void }; id: string; timers: number[]
  ready: boolean; active: number; heardAt: number; floor: number
  turn: string; replied: boolean; busy: number; made: boolean
  /** done = the last thing was saved, and no form was changed since. */
  code: string | null; read: boolean; done: boolean; leaving: boolean; skip: boolean
  page: string; told: string; advice: string
  /** Everything the database answered in this talk, and the gate that plays only what stands in it. */
  facts: Facts; voice: VoiceGate; lies: number; say: { en: string; ml: string } | null
  gate: ReturnType<typeof createGate>; kept: ArrayBuffer[]; waiting: ArrayBuffer[]; cut: number; cuts: number; handle: string; joining: boolean; used: Used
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
  lastBid = bid
  const early: ArrayBuffer[] = [] // said while still connecting: sent as soon as the line is open
  const player = createStreamPlayer((on) => { if (now?.player === player) onVoice(now, on) }) // made in the tap, or phones keep it silent
  set((s) => ({ ...IDLE, log: s.log, card: s.card, items: s.items, change: s.change, waiting: s.waiting, queue: s.queue, needsTap: s.needsTap, count: s.count, hold: holdWanted(), phase: 'starting', open: liveKnown }))
  let mic: Awaited<ReturnType<typeof openMicStream>> | undefined
  const fail = (r: 'fallback' | 'no', note = '') => {
    if (mic && 'off' in mic) mic.off()
    player.close()
    if (mine === attempt) { set({ phase: 'off', open: r === 'no' && !!(get().card || get().count || get().items || get().change), note }); holdSounds(false) }
    return r
  }
  holdSounds(true)
  let s: Session | null = null
  const openMic = () => openMicStream((pcm, rms) => {
    if (s?.ready && now === s) return onMic(s, pcm, rms)
    if (mine !== attempt) return
    early.push(pcm)
    if (early.length > 250) early.shift() // 10 seconds
    if (get().phase !== 'off') { set({ phase: 'listening' }); glow(rms * 9) }
  }, () => endTalk('The microphone was switched off. Tap the circle to talk again.'))
  const micSoon = liveKnown ? openMic() : null
  let key: Key
  try {
    key = await post(bid, 'live-token', { screen, lang: useGuide.getState().lang })
  } catch (e) {
    mic = await micSoon ?? undefined
    return detail(e)?.code === 'live_limit' ? fail('no', detail(e)!.message ?? '') : fail('fallback')
  }
  mic = await (micSoon ?? (key.on ? openMic() : undefined))
  if (mine !== attempt) return fail('no')
  if (!key.on) return fail('fallback')
  if (!mic || 'error' in mic) return fail('no', mic && 'error' in mic ? mic.error : '')
  set({ open: true, secondsLeft: key.seconds_left })
  const facts = new Facts()
  s = { bid, ws: openLine(key), player, mic, id: key.session_id, timers: [], ready: false, active: Date.now(), heardAt: Date.now(), floor: 0.01, turn: '', replied: false, busy: 0, made: false, code: null, read: false, done: false, leaving: false, skip: false, page: '', told: `${screen.page}|${screen.route}`, advice: '', facts, voice: createVoiceGate(facts, player.add), lies: 0, say: null, gate: createGate(), kept: [], waiting: [], cut: 0, cuts: 0, handle: '', joining: false, used: { text_in: 0, audio_in: 0, text_out: 0, audio_out: 0 } }
  const it = s
  now = it
  it.facts.unsaved = () => !it.done && (formOpen() || !!get().count)
  it.facts.add(key.facts)
  const ok = await connect(it, it.ws, key.model)
  if (now !== it) return 'no' // ended while connecting
  if (!ok) { now = null; it.ws.close(); void post(bid, 'live-beat', { session_id: it.id }).catch(() => undefined); return fail('fallback') }
  liveKnown = true
  try { localStorage.setItem(KNOWN, '1') } catch { /* private mode */ }
  it.active = it.heardAt = Date.now()
  if (formOpen()) await refill(it) // a form was waiting: give the voice what is on it, and a fresh code
  it.ready = true
  if (!get().hold) for (const pcm of early.splice(0)) sendAudio(it, pcm)
  if (get().phase === 'starting') set({ phase: 'listening' })
  it.timers.push(
    window.setInterval(() => tick(it), 250),
    window.setInterval(() => void post<{ seconds_left: number }>(bid, 'live-beat', { session_id: it.id, used: it.used }).then((r) => { if (now === it) set({ secondsLeft: r.seconds_left }) }).catch(() => undefined), 30_000),
    window.setInterval(() => set((x) => ({ secondsLeft: x.secondsLeft == null ? null : Math.max(0, x.secondsLeft - 1) })), 1000),
  )
  return 'live'
}

function openLine(key: Key) {
  const ws = new WebSocket(`${key.url}?access_token=${encodeURIComponent(key.token)}`)
  ws.binaryType = 'arraybuffer'
  return ws
}
/** Resolves once Google is ready to listen. After that, a line that breaks is opened again by itself. */
function connect(s: Session, ws: WebSocket, model: string): Promise<boolean> {
  let connected = false
  return new Promise((resolve) => {
    const t = window.setTimeout(() => resolve(false), 8000)
    ws.onopen = () => ws.send(JSON.stringify({ setup: { model } }))
    ws.onmessage = (e: MessageEvent<ArrayBuffer | string>) => {
      let m: ServerMsg
      try { m = JSON.parse(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data)) as ServerMsg } catch { return }
      if (m.setupComplete) { window.clearTimeout(t); connected = true; resolve(true) } else if (now === s && s.ws === ws) void onServer(s, m)
    }
    ws.onclose = ws.onerror = () => {
      window.clearTimeout(t)
      if (connected && now === s && s.ws === ws) void again(s)
      resolve(false)
    }
  })
}
/** The line broke, or Google is about to close it. The form stays; a yes to an older read-back no longer counts. */
async function again(s: Session) {
  if (s.joining || now !== s) return
  s.joining = true
  s.ready = false
  s.code = null
  s.read = false
  s.skip = false
  s.cut = 0
  s.player.clear()
  s.voice.reset()
  set({ phase: 'starting', level: 0 })
  const old = s.ws
  old.onclose = old.onerror = old.onmessage = null
  old.close()
  for (const pause of TRIES) {
    if (pause) await new Promise((r) => setTimeout(r, pause))
    if (now !== s) return
    let key: Key
    try { key = await post<Key>(s.bid, 'live-token', { session_id: s.id, resume: s.handle || undefined, screen: screenNow(), lang: useGuide.getState().lang }) } catch (e) {
      if (detail(e)?.code === 'live_limit') { if (now === s) endTalk(detail(e)!.message ?? ''); return }
      continue
    }
    if (now !== s) return
    if (!key.on) break
    s.facts.add(key.facts)
    s.ws = openLine(key)
    const ok = await connect(s, s.ws, key.model)
    if (now !== s) { s.ws.onclose = s.ws.onerror = null; s.ws.close(); return }
    if (!ok) { s.ws.onclose = s.ws.onerror = null; s.ws.close(); s.handle = ''; continue } // a talk too old to go on: start a fresh one, the form is still here
    s.active = Date.now()
    if (formOpen()) await refill(s)
    if (now !== s) return
    s.joining = false
    s.ready = true
    s.busy = 0
    if (!get().hold) for (const pcm of s.waiting.splice(0)) sendAudio(s, pcm)
    s.waiting = []
    set({ phase: 'listening' })
    return
  }
  if (now === s) endTalk('The connection was lost. Tap the circle to talk again.')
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
    void post(s.bid, 'live-beat', { session_id: s.id, used: s.used }).catch(() => undefined)
  }
  holdSounds(false)
  flushTurn(s)
  set((x) => ({ phase: 'off', level: 0, held: false, offerHold: false, note, open: !!(x.card || x.count || x.items || x.change || x.saved || note) && x.open }))
}
/** Close the panel. Unsaved forms are dropped. */
export function closePanel() { round++; endTalk(); set((s) => ({ ...IDLE, log: s.log })) }
export const clearLog = () => set({ log: [] })

if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden && now) endTalk('Stopped, because the app was not in front. Tap the circle to talk again.') })

function flushTurn(s: Session | null) {
  const { heard, reply } = get()
  if (!s || s.made) return
  if (heard.trim()) addLog({ role: 'user', text: heard.trim() })
  if (reply.trim()) addLog({ role: 'bot', text: reply.trim() })
  s.made = true
}

const quiet = b64(new ArrayBuffer(1280)) // 40 ms of silence, so Google still notices when a sentence ends
const say = (s: Session, data: string) => send(s, { realtimeInput: { audio: { data, mimeType: 'audio/pcm;rate=16000' } } })
const sendAudio = (s: Session, pcm: ArrayBuffer) => say(s, b64(pcm))
/** The glow follows the voice slowly, a few times a second. */
let glowAt = 0
function glow(to: number) {
  const t = Date.now()
  if (t - glowAt < 160) return
  glowAt = t
  const was = get().level, next = was + (Math.min(1, to) - was) * 0.4
  if (Math.abs(next - was) > 0.02) set({ level: next })
}

function onMic(s: Session, pcm: ArrayBuffer, rms: number) {
  const { hold, held, phase } = get()
  s.floor += (rms - s.floor) * (rms < s.floor ? 0.3 : 0.005)
  if (held || (!hold && rms > Math.max(0.012, s.floor * 2.5) && Date.now() - s.heardAt < NOISE_CAP_MS)) s.active = Date.now()
  if (!s.ready) { if (!hold || held) { s.waiting.push(pcm); if (s.waiting.length > 250) s.waiting.shift() } return }
  if (hold) { if (held) { for (const p of s.waiting.splice(0)) sendAudio(s, p); sendAudio(s, pcm) } else say(s, quiet) }
  else if (phase === 'speaking') {
    // Only a person close to the phone may cut the voice off. The first words are kept and sent with the rest.
    s.kept.push(pcm)
    if (s.kept.length > 12) s.kept.shift()
    if (s.gate.hears({ rms, crossings: crossings(new Int16Array(pcm)) }, s.floor)) for (const p of s.kept.splice(0)) sendAudio(s, p)
    else say(s, quiet)
  } else { s.kept = []; s.gate.reset(); sendAudio(s, pcm) }
  if (phase === 'listening') glow(hold && !held ? 0 : rms * 9)
}
/** The person went to another page. Told quietly, at a moment when nobody is speaking: it would cut the voice off. */
export function tellPage(screen: Screen) {
  const s = now, key = `${screen.page}|${screen.route}`
  if (!s) return
  if (key === s.told) { s.page = ''; return }
  s.told = key
  void openPage(s, screen).then((p) => { if (now === s && s.told === key) s.page = JSON.stringify({ ...screen, ...p }) })
}
/** The record that is open on this page, read from the database by the server. Its figures may then be said. */
async function openPage(s: Session, screen: Screen): Promise<Record<string, unknown>> {
  try {
    const r = await post<OpenPage>(s.bid, 'page', { page: screen.page, route: screen.route })
    s.facts.add(r.facts)
    return { open: r.page }
  } catch { return {} } // the page's name is enough
}
/** The quiet advice line, while a talk is on: said once, when nobody speaks. */
export function adviseTalk(text: string) { if (now) { now.facts.add(text); now.advice = text } }
function onVoice(s: Session, on: boolean) {
  s.active = Date.now()
  if (s.joining) return
  if (on) set({ phase: 'speaking' })
  else if (get().phase === 'speaking') set({ phase: s.busy ? 'thinking' : 'listening' })
}
function tick(s: Session) {
  if (now !== s) return
  const { phase, secondsLeft, card, count } = get()
  if (phase === 'speaking') { s.active = Date.now(); glow(s.player.level() * 5) }
  if (s.cut && Date.now() - s.cut > NO_WORDS_MS) falseStop(s)
  if (s.page && s.ready && phase === 'listening' && !s.busy && !s.code && Date.now() - s.heardAt > 1200 && Date.now() - s.active > 600) {
    send(s, { clientContent: { turns: [{ role: 'user', parts: [{ text: `[Screen now: ${s.page}. Only a fact. Do not answer this.]` }] }], turnComplete: false } })
    s.page = ''
  }
  if (s.advice && s.ready && phase === 'listening' && !s.busy && !formOpen() && Date.now() - s.heardAt > 4000 && Date.now() - s.active > 1500) {
    send(s, { realtimeInput: { text: `[Advice for this page: ${s.advice} Say it once, in one short sentence.]` } })
    s.advice = ''
    s.active = Date.now()
  }
  if (secondsLeft === 0) return endTalk('Your live voice time for today is used. You can still type.')
  if (s.leaving && s.player.left() === 0) return closePanel()
  if (!s.busy && !s.joining && Date.now() - s.active > (card || count ? SILENCE_WITH_FORM_MS : SILENCE_MS)) endTalk(card || count ? 'I stopped listening. Tap the circle to go on.' : '')
}

/** The voice was cut off and no words followed. It goes on by itself; after two of these the "Hold to talk" button is offered. */
function falseStop(s: Session) {
  s.cut = 0
  s.cuts++
  send(s, { realtimeInput: { text: '[That was only noise, nobody spoke. Go on from where you were cut off; do not mention the noise.]' } })
  if (s.cuts >= 2 && !get().hold) set({ offerHold: true })
}

/** The voice said something no result says. Nothing of it is heard: it is given the server's own sentence. After two times the screen answers. */
function stopLie(s: Session) {
  s.lies++
  if (s.facts.claimed) {
    s.facts.claimed = false
    if (s.lies < 3) return void saveForReal(s)
  }
  s.code = null // a read-back with a wrong figure is not one
  s.read = false
  if (s.lies < 2) {
    const right = s.say && inOneLanguage(s.say, s.turn)
    send(s, { realtimeInput: { text: right ? `[The app stopped you: you said something that is not in any tool result. Say exactly this and nothing else: ${String(right)}]` : '[The app stopped you: you said something that is not in any tool result. Call the right tool now. If no tool has it, say only that it is not saved in Harisree.]' } })
    return
  }
  lost(s)
}
/** The voice said "saved" and saved nothing. After a clear yes the app does it now; without one the voice is told that nothing is saved. */
async function saveForReal(s: Session) {
  s.busy++
  const r = await saveBySpokenYes(s)
  s.busy = Math.max(0, s.busy - 1)
  s.active = Date.now()
  if (now !== s) return
  send(s, { realtimeInput: { text: r.saved ? `[The app has saved it now. Say exactly this and nothing else: ${String(inOneLanguage(r.say, s.turn))}]` : `[The app stopped you: nothing is saved yet. Never say it is saved before save_now says so. The form now: ${JSON.stringify(inOneLanguage(r, s.turn))} Go on from this.]` } })
}
/** The answer cannot be spoken: the report on the screen says it. */
function lost(s: Session) {
  set((x) => ({ note: 'Please see the screen.', reply: '', report: x.report }))
  unanswered(s)
}
/** For the owner's list in Settings, Learning. The person's name is never kept. */
function unanswered(s: Session) {
  if (s.turn.trim()) void api(bizPath(s.bid, '/learning/unanswered'), { method: 'POST', body: { q: s.turn.trim().slice(-400) } }).catch(() => undefined)
}

type Tokens = { modality?: string; tokenCount?: number }[]
/** Every answer is charged for what it had to read again, so each report is added. */
function count(u: Used, m: NonNullable<ServerMsg['usageMetadata']>) {
  const of = (t: Tokens | undefined) => (t ?? []).reduce((a, x) => a + (x.modality === 'AUDIO' ? x.tokenCount ?? 0 : 0), 0)
  const heard = of(m.promptTokensDetails), spoken = of(m.responseTokensDetails)
  u.audio_in += heard
  u.text_in += Math.max(0, (m.promptTokenCount ?? 0) - heard) // rules, tools and earlier answers; Google does not label all of it
  u.audio_out += spoken
  u.text_out += Math.max(0, (m.responseTokenCount ?? 0) - spoken) + (m.thoughtsTokenCount ?? 0)
}

interface ServerMsg {
  setupComplete?: unknown
  goAway?: unknown
  sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean }
  usageMetadata?: { promptTokenCount?: number; responseTokenCount?: number; promptTokensDetails?: Tokens; responseTokensDetails?: Tokens; thoughtsTokenCount?: number }
  serverContent?: {
    modelTurn?: { parts?: { inlineData?: { data: string } }[] }
    inputTranscription?: { text?: string }; outputTranscription?: { text?: string }
    interrupted?: boolean; generationComplete?: boolean; turnComplete?: boolean
  }
  toolCall?: { functionCalls?: { id: string; name: string; args?: Record<string, unknown> }[] }
}

async function onServer(s: Session, m: ServerMsg) {
  if (m.usageMetadata) count(s.used, m.usageMetadata)
  if (m.sessionResumptionUpdate) s.handle = m.sessionResumptionUpdate.resumable ? m.sessionResumptionUpdate.newHandle ?? '' : ''
  if (m.goAway) return void again(s)
  const c = m.serverContent
  if (c) {
    s.active = Date.now()
    if (c.interrupted) {
      if (s.code && s.replied && !s.voice.holding() && !s.voice.stopped() && s.player.left() < READ_TAIL_S) s.read = true
      if (s.player.left() > 0.3 && !s.skip && !get().hold && Date.now() - s.heardAt > 1500) s.cut = Date.now() // was it a person? The words tell
      s.player.clear()
      s.voice.reset()
    }
    if (c.inputTranscription?.text) {
      if (c.inputTranscription.text.trim()) s.cut = 0
      if (s.replied) { flushTurn(s); s.replied = false; s.made = false; s.turn = ''; s.lies = 0; set({ heard: '', reply: '', note: '', saved: null }) }
      s.turn += c.inputTranscription.text
      s.heardAt = Date.now()
      s.facts.hear(c.inputTranscription.text)
      set({ heard: s.turn.trim() })
    }
    for (const p of c.modelTurn?.parts ?? []) if (p.inlineData?.data && !s.skip) { s.replied = true; s.cut = 0; s.voice.sound(p.inlineData.data) }
    if (c.outputTranscription?.text && !s.skip) {
      s.replied = true
      const was = s.voice.shown()
      if (s.voice.text(c.outputTranscription.text)) stopLie(s)
      const more = s.voice.shown().slice(was.length)
      if (more) set((x) => ({ reply: x.reply + more }))
    }
    if (c.turnComplete || c.generationComplete) {
      const was = s.voice.shown(), end = s.skip ? 'ok' : s.voice.end(), more = s.voice.shown().slice(was.length)
      if (more) set((x) => ({ reply: x.reply + more }))
      if (end === 'bad') stopLie(s)
      else if (end === 'silent') { s.code = null; lost(s) }
    }
    if (c.turnComplete && s.code && s.replied && !s.skip) {
      // Read to the end only once it has been heard, not once it has been made.
      const code = s.code
      window.setTimeout(() => { if (now === s && s.code === code) s.read = true }, Math.max(0, (s.player.left() - READ_TAIL_S) * 1000))
    }
    if (c.turnComplete || c.interrupted) { s.skip = false; s.voice.reset() }
  }
  const calls = m.toolCall?.functionCalls ?? []
  if (!calls.length) return
  const line = s.ws
  s.busy++
  if (get().phase !== 'speaking') set({ phase: 'thinking', level: 0 })
  const answers = []
  for (const f of calls) answers.push({ id: f.id, name: f.name, response: inOneLanguage(await runTool(s, f.name, f.args ?? {}), s.turn) as Record<string, unknown> }) // one after the other: the form is shared
  s.busy = Math.max(0, s.busy - 1)
  s.active = Date.now()
  if (now !== s || s.ws !== line) return
  send(s, { toolResponse: { functionResponses: answers } })
  if (get().phase === 'thinking' && !s.busy) set({ phase: 'listening' })
}

interface FormReply { card: Card; tell: Tell; code?: string }
/** Counts up when a purchase is saved or closed, so an answer still on its way cannot bring it back. */
let round = 0
let synced: unknown = null
const putOnPage = (card: Card) => { setDraft((d) => toPage(card, d)); synced = draftNow() }
/** The page's Save is on its way to the server: until it answers, the voice changes nothing and saves nothing, so one purchase cannot become two. */
let pageSaving = false
const PAGE_SAVING = 'The person pressed Save on the page and it is being saved now. Change nothing. Wait a moment, then ask what is next.'
/** Is this the draft the voice itself put there? */
export const isSynced = (draft: unknown) => draft === synced
const formOpen = () => !!(get().card || get().items || get().change || (pageOpen() && hasContent(draftNow())))
/** The purchase as it is on the screen: on the page, or in the panel. */
const purchaseNow = (): Draft | Record<string, never> => {
  const c = get().card ?? get().waiting?.card ?? null
  return pageOpen() && (c || hasContent(draftNow())) ? fromPage(draftNow(), c) : c ? draftOf(c) : {}
}
async function fill(s: Session, draft: Draft | Record<string, never>, said: Record<string, unknown>, tries = 0): Promise<Tell> {
  s.code = null
  s.read = false
  if (pageSaving) return { note: PAGE_SAVING }
  const at = round
  const page = pageOpen() ? draftNow() : null
  const r = await post<FormReply>(s.bid, 'live/purchase', { draft, said, heard: s.turn.slice(-600) })
  s.facts.add({ tell: r.tell, card: r.card })
  if (pageSaving) return { note: PAGE_SAVING }
  if (now !== s || at !== round) return { note: 'That purchase is not open any more.' } // saved or closed in the meantime
  if (page && pageOpen() && draftNow() !== page && tries < 3) return fill(s, fromPage(draftNow(), get().card), said, tries + 1) // changed by hand while this was checked: the hand wins, and what was said is added to it
  s.code = r.code ?? null
  if (pageOpen()) {
    putOnPage(r.card)
    if (r.card.ready && !voiceKnowsAll(r.card, draftNow())) {
      s.code = null
      r.tell.needs_tap ??= 'The page has details that I cannot read out. Check it, then press Save on the page.'
      delete r.tell.read_back
    }
  }
  set((x) => ({ card: r.card, waiting: null, spoken: x.spoken + (Object.keys(said).length ? 1 : 0), needsTap: r.tell.needs_tap ?? '', count: null, items: null, change: null, report: null, saved: null, open: true }))
  return r.tell
}
async function fillItems(s: Session, draft: ItemDraft | Record<string, never>, said: Record<string, unknown>): Promise<Tell> {
  s.code = null
  s.read = false
  const r = await post<{ card: ItemCardData; tell: Tell; code?: string }>(s.bid, 'live/items', { draft, said })
  s.facts.add({ tell: r.tell, card: r.card })
  if (now !== s) return r.tell
  s.code = r.code ?? null
  set({ items: r.card, waiting: park('item'), needsTap: r.tell.needs_tap ?? '', card: null, change: null, count: null, report: null, saved: null, open: true })
  return r.tell
}
async function fillChange(s: Session, action: string, draft: ChangeCardData['values'], said: Record<string, unknown>): Promise<Tell> {
  s.code = null
  s.read = false
  const r = await post<{ card: ChangeCardData; tell: Tell; code?: string }>(s.bid, 'live/change', { action, draft, said })
  s.facts.add({ tell: r.tell, card: r.card })
  if (now !== s) return r.tell
  s.code = r.code ?? null
  set({ change: r.card, waiting: park(action === 'create_supplier' ? 'supplier' : action === 'create_broker' ? 'broker' : null), needsTap: r.tell.needs_tap ?? '', card: null, items: null, count: null, report: null, saved: null, open: true })
  return r.tell
}
/** Another form opens over a purchase: the purchase is kept. */
function park(what: Named | null): State['waiting'] {
  const { card, waiting } = get()
  if (!card) return waiting
  const missing = what === 'supplier' ? card.supplier : what === 'broker' ? card.broker : what === 'item' ? card.lines.find((l) => !l.item.id)?.item : null
  return { card, what: missing && !missing.id ? what : null, name: missing?.name ?? '' }
}
/** The purchase that waited, with the new name put in where it was missing. */
export function withNew(w: NonNullable<State['waiting']>, made?: { id: string; name: string }): Card {
  if (!made || !w.what) return w.card
  const ok = { id: made.id, name: made.name, state: 'ok' as const, candidates: [] }
  if (w.what === 'supplier') return { ...w.card, supplier: ok }
  if (w.what === 'broker') return { ...w.card, broker: null, terms: { ...w.card.terms, broker_id: made.id, broker_name: made.name } }
  const i = w.card.lines.findIndex((l) => !l.item.id && l.item.name === w.name)
  return { ...w.card, lines: w.card.lines.map((l, j) => (j === i ? { ...l, item: ok } : l)) }
}
/** Bring it back. The voice gets the form again and goes on with what is missing. */
function comeBack(made?: { id: string; name: string }) {
  const w = get().waiting
  if (!w) return false
  const card = withNew(w, made)
  if (pageOpen()) putOnPage(card)
  set({ card, waiting: null, items: null, change: null, count: null, open: true })
  const s = now
  if (s) void refill(s, made ? `${made.name} is saved and is on the purchase now` : 'The purchase is open again')
  else if (lastBid) void editForm(lastBid, draftOf(card)).catch(() => undefined)
  return true
}
let lastBid = ''
/** The open form, checked again as it is on the screen. */
const recheck = (s: Session): Promise<Tell> | null => {
  const { items, change } = get()
  return get().card || (pageOpen() && !items && !change && hasContent(draftNow())) ? fill(s, purchaseNow(), {}) : items ? fillItems(s, itemDraftOf(items), {}) : change ? fillChange(s, change.action, change.values, {}) : null
}
async function refill(s: Session, why = 'The form on the screen now, changed by hand') {
  const saved = get().saved
  const check = recheck(s)
  if (!check) return
  try { const tell = await check; if (saved && now === s) set({ saved }); send(s, { realtimeInput: { text: `[${why}. Say read_back or ask for what is missing.] ${JSON.stringify(tell)}` } }) } catch { /* the form shows its own problem */ }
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
      s.facts.add(result)
      s.say = result.say
      if (result.missing) unanswered(s)
      set({ report: result, open: true })
      addLogReport(s, result)
      return { say: result.say, metrics: result.metrics, rows: (result.rows ?? []).slice(0, 5).map((r) => ({ name: r.title, value: r.text ?? r.value, unit: r.unit, note: r.sub })), bills: (result.bills ?? []).slice(0, 4).map((r) => ({ supplier: r.title, total: r.value, note: r.sub })) }
    }
    if (name.endsWith('_form') || name === 'count_stock') s.done = false
    if (name === 'purchase_form') {
      if (args.start_new && pageOpen() && hasContent(draftNow())) return { error: 'A purchase is open on the page. Ask the person to save it or clear it first.' }
      return { ...(await fill(s, args.start_new ? {} : purchaseNow(), args)) }
    }
    if (name === 'item_form') return { ...(await fillItems(s, get().items && !args.start_new ? itemDraftOf(get().items!) : {}, args)) }
    if (name === 'change_form') {
      const { action, start_new, ...said } = args as { action: string; start_new?: boolean }
      const open = get().change
      return { ...(await fillChange(s, action, open && open.action === action && !start_new ? open.values : {}, said)) }
    }
    if (name === 'count_stock') {
      s.code = null
      s.read = false
      const r = await post<{ count: Omit<CountForm, 'tap_code'> | null; tell: Tell; code: string | null; tap_code?: string }>(s.bid, 'live/count', args)
      s.facts.add({ tell: r.tell, count: r.count })
      s.code = r.code ?? null
      if (r.count) set({ count: { ...r.count, tap_code: r.tap_code!, needsTap: r.tell.needs_tap }, waiting: park(null), card: null, items: null, change: null, report: null, saved: null, open: true })
      return r.tell
    }
    if (name === 'save_now') return await saveBySpokenYes(s)
    if (name === 'close_form') { s.code = null; if (!get().card && comeBack()) return { closed: true, note: 'The purchase that was waiting is open again.' }; set({ card: null, items: null, change: null, count: null, needsTap: '' }); return { closed: true } }
    if (name === 'look_at_screen') {
      const { facts, ...screen } = screenNow(location.pathname, true), done = did()
      s.facts.add({ form: screen.form, did: done }) // the person's own form and actions; the rows are never a source of figures
      return { ...screen, ...(await openPage(s, screen)), did: done, rows: facts }
    }
    if (name === 'end_talk') { s.leaving = true; return { ok: true } }
    return { error: 'That is not possible by voice.' }
  } catch (e) {
    return { error: detail(e)?.message ?? friendlyApiError(e) }
  }
}
function addLogReport(s: Session, report: Report) { flushTurn(s); addLog({ role: 'report', report }) }

async function saveBySpokenYes(s: Session): Promise<Record<string, unknown>> {
  const { card, items, change } = get()
  if (!s.turn.trim()) await new Promise((r) => setTimeout(r, 700)) // the words can arrive just after the call
  const readAgain = async (message: string) => {
    const check = recheck(s)
    return { saved: false, message, ...(check ? await check : {}) }
  }
  if (pageSaving) return { saved: false, message: PAGE_SAVING }
  if (!s.code || !s.read) return readAgain('Not saved. Read the details completely first, then wait for a yes.')
  const code = s.code
  s.code = null
  s.read = false
  set({ savingByVoice: true })
  try {
    const r = await post<SaveReply>(s.bid, 'live/yes', { code, heard: s.turn.slice(-400), draft: card ? draftOf(card) : items ? itemDraftOf(items) : change ? change.values : null })
    onSaved(r)
    s.facts.add(r.say)
    return { saved: true, say: r.say }
  } catch (e) {
    const d = detail(e)
    if (d?.needs_tap) { set({ needsTap: d.message ?? 'Please check the form, then press Save.' }); return { saved: false, message: d.message, needs_tap: true } }
    if (d?.code === 'not_a_yes' && !card && !items && !change) return { saved: false, message: d.message }
    return readAgain(d?.message ?? friendlyApiError(e))
  } finally { set({ savingByVoice: false }) }
}

interface SaveReply { say: { en: string; ml: string }; id?: string; undo_code?: string; items?: SavedItem[] }
function onSaved(r: SaveReply) {
  if (now) now.done = true
  const made = madeBy(r.id, r.items)
  round++
  if (get().card && pageOpen()) { useWizardDraft.getState().reset(); usePageForm.setState((p) => ({ voiceSaved: p.voiceSaved + 1 })) }
  set({ card: null, items: null, change: null, count: null, needsTap: '', saved: { text: r.say.en, undo: r.undo_code, until: Date.now() + 10_000 } })
  void queryClient.invalidateQueries()
  if (!comeBack(made)) nextFromPhoto(r.items)
}
/** What was just made for the purchase that waits. */
function madeBy(id?: string, items?: SavedItem[]) {
  const { change, waiting } = get()
  if (!waiting?.what) return undefined
  if (waiting.what === 'item') return items?.[0] && { id: items[0].id, name: items[0].name }
  const name = String(change?.values.name ?? '')
  return id && name ? { id, name } : undefined
}

// ------------------------------------------------------------------ the screen's own buttons

/** A field was changed by hand. Same draft as the voice, so they cannot disagree. */
export async function editForm(bid: string, draft: Draft): Promise<void> {
  const at = round
  if (now) { const tell = await fill(now, draft, {}); if (now) send(now, { realtimeInput: { text: `[The person changed the form by hand. It now says:] ${JSON.stringify(tell)}` } }); return }
  const card = await post<Card>(bid, 'purchase-card', draft)
  if (at !== round) return
  if (pageOpen()) putOnPage(card)
  set({ card })
}
export async function editItems(bid: string, draft: ItemDraft): Promise<void> {
  if (now) { const tell = await fillItems(now, draft, {}); if (now) send(now, { realtimeInput: { text: `[The person changed the form by hand. It now says:] ${JSON.stringify(tell)}` } }); return }
  set({ items: await post<ItemCardData>(bid, 'item-card', { draft }) })
}
export async function editChange(bid: string, action: string, draft: ChangeCardData['values']): Promise<void> {
  if (now) { const tell = await fillChange(now, action, draft, {}); if (now) send(now, { realtimeInput: { text: `[The person changed the form by hand. It now says:] ${JSON.stringify(tell)}` } }); return }
  set({ change: await post<ChangeCardData>(bid, 'change-card', { action, draft }) })
}
/** The New purchase page was changed by hand while a talk is on. */
export async function pageChanged(bid: string): Promise<void> {
  if (!now && !get().card) return
  if (!hasContent(draftNow()) && !get().card) return
  await editForm(bid, fromPage(draftNow(), get().card))
}
/** The New purchase page opens: a purchase begun by voice moves onto it. */
export function pageOpens(): boolean {
  window.clearTimeout(closing)
  usePageForm.setState({ on: true })
  const { card } = get()
  if (!card) return false
  putOnPage(card)
  return true
}
/** The page is left: its purchase is a saved draft there, or was dropped. It must not live on in the panel as a second copy. */
export function pageCloses() {
  usePageForm.setState({ on: false })
  window.clearTimeout(closing)
  closing = window.setTimeout(dropPage, 0)
}
let closing: number | undefined
function dropPage() {
  if (!get().card && !get().waiting) return
  round++
  if (now) { now.code = null; send(now, { realtimeInput: { text: '[The person left the purchase page. That purchase is not open any more and was not saved.]' } }) }
  set({ card: null, waiting: null, needsTap: '' })
}
/** Save was pressed on the page: a yes to an older read-back no longer counts. False while a spoken yes is being saved. */
export function pageSaves(): boolean {
  if (get().savingByVoice) return false
  if (now) now.code = null
  pageSaving = true
  return true
}
/** The page's own save has ended, well or not. */
export const pageSaveEnds = () => { pageSaving = false }
/** The page saved its purchase: nothing of it is left for the voice. */
export function pageSaved() {
  if (get().phase === 'off' && !get().card && !get().waiting) return
  round++
  if (now) send(now, { realtimeInput: { text: '[The person pressed Save on the page. The purchase is saved.]' } })
  set({ card: null, waiting: null, needsTap: '' })
}
/** "New broker: Ravi" on the form. */
export async function makeNew(bid: string, what: Named, name: string): Promise<void> {
  lastBid = bid
  set({ waiting: park(what) })
  try {
    if (what === 'item') {
      if (now) { const tell = await fillItems(now, {}, { lines: [{ name }] }); if (now) send(now, { realtimeInput: { text: `[The person opened the form for a new item by hand.] ${JSON.stringify(tell)}` } }); return }
      const items = await post<ItemCardData>(bid, 'item-card', { draft: {}, said: { lines: [{ name }] } })
      set({ items, card: null })
    } else {
      const action = `create_${what}`
      if (now) { const tell = await fillChange(now, action, {}, { name }); if (now) send(now, { realtimeInput: { text: `[The person opened the form for a new ${what} by hand.] ${JSON.stringify(tell)}` } }); return }
      const change = await post<ChangeCardData>(bid, 'change-card', { action, draft: { name } })
      set({ change, card: null })
    }
  } catch (e) { set({ waiting: null }); throw e }
}
/** Saved with the button: nothing is left for a spoken yes. */
/** A photo taken in the talk panel. The forms open one after the other; the voice asks for what is missing and a yes can save them. */
export async function photoInTalk(bid: string, files: File[]): Promise<void> {
  photoBid = bid
  set({ reading: true, open: true, note: '' })
  try {
    const r = await readPhotos(bid, files)
    if (!get().open) return // closed while reading
    set({ queue: r.steps, ...(r.steps.length ? { card: null, items: null, change: null, count: null, saved: null } : { note: r.message ?? '' }) })
    nextFromPhoto()
  } finally { set({ reading: false }) }
}
let photoBid = ''
function nextFromPhoto(saved?: SavedItem[]) {
  const [step, ...rest] = withSaved(get().queue, saved)
  if (!step) return
  set({ queue: rest })
  const undo = get().saved // stays beside the next form
  const open = step.kind === 'items' ? editItems(photoBid, itemDraftOf(step.card)) : editForm(photoBid, step.draft)
  void open.then(() => set({ saved: undo, open: true })).catch(() => set(step.kind === 'items' ? { items: step.card } : { card: step.card }))
}
export function skipForm() {
  if (!get().card && comeBack()) return
  round++
  if (now) { now.code = null; send(now, { realtimeInput: { text: '[The person skipped this form. It is not saved.]' } }) }
  set({ card: null, items: null, change: null, needsTap: '' })
  nextFromPhoto()
}
export function savedByTap(text: string, undo?: string, items?: SavedItem[], id?: string) {
  const made = madeBy(id, items)
  round++
  if (now) { now.code = null; send(now, { realtimeInput: { text: '[The person pressed Save on the screen. It is saved.]' } }) }
  set({ card: null, items: null, change: null, needsTap: '', saved: { text, undo, until: Date.now() + 10_000 } })
  if (!comeBack(made)) nextFromPhoto(items)
}
export async function saveCountByTap(bid: string, c: CountForm) {
  if (now) now.code = null
  onSaved(await post<SaveReply>(bid, 'live/tap', { code: c.tap_code }))
}
export async function undoSaved(bid: string, code: string) {
  const r = await post<{ what?: string } | undefined>(bid, 'live/undo', { code })
  set({ saved: { text: r?.what === 'items' ? 'Taken back. The new items were not kept.' : 'Taken back. The purchase was not kept.', until: Date.now() + 4000 } })
  void queryClient.invalidateQueries()
}
export function setHold(hold: boolean) {
  try { localStorage.setItem(HOLD_KEY, hold ? '1' : '0') } catch { /* private mode */ }
  set({ hold, held: false, offerHold: false })
}
/** The "Hold to talk" button goes down or up. */
export function press(held: boolean) {
  if (!get().hold || get().held === held) return
  if (held && get().phase === 'speaking') hush()
  if (now) now.active = Date.now()
  set({ held })
}
/** Tap on the circle while it talks: stop talking and listen. */
export function hush() { if (now) { now.skip = true; now.cut = 0; now.player.clear(); now.voice.reset(); set({ phase: 'listening' }) } }
