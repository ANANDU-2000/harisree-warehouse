/** Harisree Assistant: chat over the backend agent (POST /agent/chat, NDJSON). Writes are only proposed; the user taps Confirm. */
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Bell, ChevronDown, History, Plus, Volume2, X } from '@/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ApiError, api, apiStream, bizPath } from '@/api/client'
import { useBusinessId, useSession } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { currentPushEndpoint, enablePush, pushSupported } from '@/lib/push'
import { holdSounds } from '@/lib/feedback'
import { recordingToWav } from '@/lib/wav'
import { useLiveAlerts } from '@/realtime/useAlertWatcher'
import { Button, toast, useBreakpoint } from '@/ui'
import { PurchaseCard, type Card } from './PurchaseCard'
import { BusinessActionCard, FollowUps } from './BusinessActionCard'
import { ChatInput } from './ChatInput'
import { fetchChat, fetchChats, putChat, removeServerChat, type ServerChat } from './chatApi'
import { deleteChat, latestChatId, listChats, loadChat, localChats, newChatId, saveChat, type ChatSummary } from './chatStore'
import { HistoryPanel } from './HistoryPanel'
import { LiveVoice, type LivePhase } from './LiveVoice'
import { SuggestedPrompts } from './SuggestedPrompts'
import { useRecorder, type Capture } from './useRecorder'
import { createVoicePlayer, type SpeakEnd } from './voicePlayer'
import { ThinkingBubble, VoiceStatus, type VoiceState } from './VoiceStatus'

type AgentEvent =
  | { type: 'card'; tool: string; card: Card }
  | { type: 'data'; tool: string; data: Record<string, unknown> }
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
  | { id: number; role: 'data'; tool: string; data: Record<string, unknown> }


type Lang = 'auto' | 'en' | 'ml'
const LANGS: { id: Lang; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'en', label: 'English' },
  { id: 'ml', label: 'മലയാളം' },
]
const LANG_KEY = 'harisree.assistant.lang'
const hasMalayalam = (t: string) => /[\u0D00-\u0D7F]/.test(t)

/** How a turn ended. heard: the server understood the recording. needsTap: a card is waiting for the person. */
type TurnResult = { state: 'ok' | 'failed' | 'replaced'; heard: string; needsTap: boolean; speech: Promise<SpeakEnd> | null }
const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms))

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

/** The real brand logo is the assistant's face everywhere (no bot cartoon). */
function Avatar({ className = 'size-8' }: { className?: string }) {
  return <img src="/brand/logo.webp" alt="" aria-hidden className={`${className} shrink-0 rounded-full bg-surface2 object-cover`} />
}

export default function AssistantPage() {
  const bid = useBusinessId()
  const bp = useBreakpoint()
  const profile = useSession((s) => s.profile) as { full_name?: string | null; name?: string | null } | null
  const firstName = (profile?.full_name ?? profile?.name ?? '').trim().split(/\s+/)[0] ?? ''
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
  const userId = String((profile as { id?: string | null } | null)?.id ?? 'me')
  const [convId, setConvId] = useState<string>(() => latestChatId(userId, bid) ?? newChatId())
  const [msgs, setMsgs] = useState<Msg[]>(() => loadChat<Msg>(userId, bid, convId))
  const [historyOpen, setHistoryOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [lang, setLang] = useState<Lang>(() => {
    const v = localStorage.getItem(LANG_KEY)
    return v === 'en' || v === 'ml' ? v : 'auto'
  })
  const langRef = useRef(lang) // the recorder's onstop closure is made when recording starts: it must read the language chosen now, not then
  const confirming = useRef(new Set<number>()) // confirm prompts with a save in flight: a second tap must not save twice
  const { recording, level, seconds, start: startMic, stop: stopRecording, cancel: cancelRecording, active: micActive } = useRecorder()
  const [speaking, setSpeaking] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const lastBlob = useRef<Blob | null>(null)
  const [player] = useState(() => createVoicePlayer(setSpeaking))
  const voiceWarned = useRef(false)
  // Live conversation: null when off. `liveRun` changes whenever it is ended or interrupted, so an older loop stops by itself.
  const [live, setLive] = useState<LivePhase | null>(null)
  const [caption, setCaption] = useState({ heard: '', reply: '' })
  const liveRun = useRef(0)
  const nextId = useRef(msgs.reduce((n, m) => Math.max(n, m.id), 0) + 1)
  const endRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (msgs.length > 0 || status) endRef.current?.scrollIntoView({ block: 'end' }) // not on the empty screen: it must open at the top
  }, [msgs, status])
  useEffect(() => () => {
    liveRun.current++
    abortRef.current?.abort()
    player.stop()
  }, [player])
  // Alert beeps and button sounds stay quiet while the mic or the voice is on.
  const voiceOn = recording || speaking || live !== null
  useEffect(() => { holdSounds(voiceOn); return () => holdSounds(false) }, [voiceOn])
  const chooseLang = (l: Lang) => { langRef.current = l; setLang(l); localStorage.setItem(LANG_KEY, l) }

  /** Play the server's spoken answer; with none, or if it cannot be played, use the device's own voice. */
  const speak = async (text: string, audio?: { b64: string; mime?: string }): Promise<SpeakEnd> => {
    let end = await player.speak(text, audio)
    if (end === 'failed' && audio) end = await player.speak(text)
    if (end === 'blocked') toast.info('Tap the speaker icon to hear the answer.')
    return end
  }

  // Chats are saved on this device at once and copied to the server a moment later; if the server is unreachable the device copy still works.
  const [serverChats, setServerChats] = useState<ServerChat[]>([])
  const pendingSync = useRef(new Map<string, { title: string; messages: Record<string, unknown>[] }>())
  const syncTimer = useRef<number | null>(null)
  const flushSync = () => {
    if (syncTimer.current !== null) { window.clearTimeout(syncTimer.current); syncTimer.current = null }
    for (const [id, body] of pendingSync.current) void putChat(bid, id, body).catch(() => undefined)
    pendingSync.current.clear()
  }
  const viewing = useRef(convId)
  useEffect(() => {
    viewing.current = convId
    const out = saveChat(userId, bid, convId, msgs as unknown as Record<string, unknown>[])
    if (!out) return
    pendingSync.current.set(convId, out)
    if (syncTimer.current !== null) window.clearTimeout(syncTimer.current)
    syncTimer.current = window.setTimeout(flushSync, 1000)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgs, userId, bid, convId])
  useEffect(() => flushSync, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const list = await fetchChats(bid)
        if (!alive) return
        setServerChats(list)
        const have = new Set(list.map((c) => c.id))
        for (const c of localChats(userId, bid)) if (!have.has(c.id)) void putChat(bid, c.id, { title: c.title, messages: c.messages }).catch(() => undefined) // upload chats made before the server copy existed
      } catch { /* offline or not allowed: keep the device copy */ }
    })()
    return () => { alive = false }
  }, [bid, userId])
  const resetView = () => {
    endLive()
    cancelRecording()
    abortRef.current?.abort()
    player.stop()
    setText('')
    setVoiceError(null)
    setHistoryOpen(false)
  }
  const newChat = () => {
    resetView()
    setMsgs([])
    setConvId(newChatId())
  }
  const openChat = (id: string) => {
    if (id === convId) { setHistoryOpen(false); return }
    resetView()
    const local = loadChat<Msg>(userId, bid, id)
    nextId.current = local.reduce((n, x) => Math.max(n, x.id), 0) + 1
    viewing.current = id
    setMsgs(local)
    setConvId(id)
    if (local.length === 0) {
      void fetchChat(bid, id).then((full) => {
        if (viewing.current !== id) return
        const m = full.messages as unknown as Msg[]
        nextId.current = m.reduce((n, x) => Math.max(n, x.id), 0) + 1
        setMsgs(m)
      }).catch(() => toast.error('Could not open that chat. Check your connection.'))
    }
  }
  const removeChat = (id: string) => {
    deleteChat(userId, bid, id)
    pendingSync.current.delete(id)
    void removeServerChat(bid, id).catch(() => toast.error('Deleted on this device, but not on the server. Check your connection.'))
    setServerChats((x) => x.filter((c) => c.id !== id))
    if (id === convId) { setMsgs([]); setConvId(newChatId()) } else setMsgs((x) => [...x]) // re-render the list
  }
  /** Device chats plus server chats, newest first; a chat on both shows once. */
  const historyItems = () => {
    const byId = new Map<string, ChatSummary>(listChats(userId, bid).map((c) => [c.id, c]))
    for (const c of serverChats) if (!byId.has(c.id)) byId.set(c.id, { id: c.id, title: c.title, at: Date.parse(c.updated_at), count: c.count })
    return [...byId.values()].sort((x, y) => y.at - x.at)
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
  const push = (m: NewMsg): number => {
    const id = nextId.current++
    setMsgs((x) => [...x, { ...m, id } as Msg])
    return id
  }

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

  /** Start a turn: it replaces one still running and silences any reply still playing. */
  const beginTurn = (label: string) => {
    abortRef.current?.abort()
    player.stop()
    setVoiceError(null)
    setBusy(true)
    setStatus(label)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    return ctrl
  }

  /** One agent turn (typed or spoken): both stream the same NDJSON events. `mayTalk` is asked before every spoken reply. */
  const runTurn = async (path: string, body: unknown, spoken: boolean, ctrl: AbortController, mayTalk: () => boolean = () => true): Promise<TurnResult> => {
    const out: TurnResult = { state: 'ok', heard: '', needsTap: false, speech: null }
    let bot: { id: number; text: string } | null = null
    /** The text is on screen: the mic and the box are free again while the voice reply is still being made. */
    const unlock = () => { if (abortRef.current === ctrl) { setBusy(false); setStatus('') } }
    // Never talk while the mic is on: the assistant would hear itself.
    const talk = (audio?: { b64: string; mime?: string }) => { if (bot && !micActive() && mayTalk()) out.speech = speak(bot.text, audio) }
    try {
      for await (const ev of apiStream<AgentEvent>(path, body, ctrl.signal)) {
        if (ctrl.signal.aborted) break // lines already received for a turn that was replaced
        if (ev.type === 'tool') setStatus(TOOL_LABEL[ev.tool] ?? 'Working')
        else if (ev.type === 'transcript') { out.heard = ev.text; push({ role: 'user', text: ev.text }); setCaption({ heard: ev.text, reply: '' }); setStatus('Thinking') }
        else if (ev.type === 'text') { bot = { text: ev.text, id: push({ role: 'bot', text: ev.text }) }; setCaption((c) => ({ ...c, reply: ev.text })); unlock() }
        else if (ev.type === 'audio') {
          const id = bot?.id
          setMsgs((x) => x.map((m) => (m.id === id && m.role === 'bot' ? { ...m, audio: ev.b64 } : m)))
          talk(ev)
        }
        else if (ev.type === 'audio_failed') {
          // The server could not make the voice: read the answer with the device's own voice and say so once.
          if (!voiceWarned.current) toast.info("The assistant's voice is not available right now. Reading the answer with this device's voice.")
          voiceWarned.current = true
          talk()
        }
        else if (ev.type === 'data') push({ role: 'data', tool: ev.tool, data: ev.data })
        else if (ev.type === 'card') { out.needsTap = true; push({ role: 'card', card: ev.card }); unlock() }
        else if (ev.type === 'confirm') { out.needsTap = true; push({ role: 'confirm', summary: ev.summary, token: ev.confirm_token, state: 'open' }); unlock() }
      }
    } catch (e) {
      if (!ctrl.signal.aborted) {
        out.state = 'failed'
        if (spoken && lastBlob.current) setVoiceError(friendlyApiError(e))
        else push({ role: 'bot', text: friendlyApiError(e) })
      }
    } finally {
      unlock()
    }
    if (ctrl.signal.aborted) out.state = 'replaced'
    return out
  }

  const send = async (raw: string) => {
    const message = raw.trim()
    if (!message || busy || !bid) return
    endLive()
    cancelRecording()
    setText('')
    push({ role: 'user', text: message })
    await runTurn(bizPath(bid, '/agent/chat'), { message, history: historyRef.current }, false, beginTurn('Thinking'))
  }

  /** Copy a supplier's last purchase into a fresh card for today. No AI is involved. */
  const repeatLast = async (name: string) => {
    const supplier = name.trim()
    if (!supplier || busy || !bid) return
    const chatId = viewing.current
    setBusy(true)
    setStatus('Finding the last purchase')
    try {
      const card = await api<Card>(bizPath(bid, '/agent/purchase-card/repeat'), { method: 'POST', body: { supplier } })
      if (viewing.current !== chatId) return // the user opened another chat meanwhile
      push({ role: 'user', text: `Repeat the last purchase from ${supplier}` })
      push({ role: 'card', card })
    } catch (e) {
      if (viewing.current === chatId) push({ role: 'bot', text: friendlyApiError(e) })
    } finally {
      setBusy(false)
      setStatus('')
    }
  }

  const sendVoice = async (blob: Blob, mayTalk?: () => boolean): Promise<TurnResult> => {
    lastBlob.current = blob
    const ctrl = beginTurn('Understanding what you said')
    let wav: Blob
    try {
      wav = await recordingToWav(blob)
    } catch {
      if (abortRef.current === ctrl && !ctrl.signal.aborted) { setBusy(false); setStatus(''); setVoiceError('I could not read that recording.') }
      return { state: 'failed', heard: '', needsTap: false, speech: null }
    }
    if (ctrl.signal.aborted) return { state: 'replaced', heard: '', needsTap: false, speech: null }
    const fd = new FormData()
    fd.append('audio', wav, 'speech.wav')
    fd.append('history', JSON.stringify(historyRef.current))
    return runTurn(`${bizPath(bid, '/agent/voice')}?lang=${langRef.current}`, fd, true, ctrl, mayTalk)
  }

  /** The mic is never locked: opening it silences the reply at once and replaces a turn that is still running. */
  const openMic = (auto: boolean, onOpen?: () => void): Promise<Capture> => {
    player.stop()
    return startMic({
      auto,
      onOpen: () => {
        abortRef.current?.abort()
        setBusy(false)
        setStatus('')
        setVoiceError(null)
        onOpen?.()
      },
    })
  }

  const startRecording = async () => {
    if (!bid || micActive()) return
    player.stop()
    player.unlock()
    const cap = await openMic(false)
    if (cap.kind === 'error') toast.error(cap.message)
    if (cap.kind === 'audio') await sendVoice(cap.blob)
  }

  /** Leave the live conversation. An answer still on its way is finished as text only. */
  const endLive = () => {
    if (live === null) return
    liveRun.current++
    setLive(null)
    cancelRecording()
    player.stop()
  }

  /** Listen, answer, speak, listen again: strictly one after the other, so the mic and the voice are never on together. */
  const runLive = async () => {
    if (!bid) return
    const run = ++liveRun.current
    const on = () => liveRun.current === run
    player.stop()
    player.unlock()
    while (on()) {
      setLive('starting')
      const cap = await openMic(true, () => { if (on()) setLive('listening') })
      if (!on()) return
      if (cap.kind === 'error') { setLive(null); toast.error(cap.message); return }
      if (cap.kind !== 'audio') { setLive('paused'); return } // nobody spoke: the mic is off until the next tap
      setLive('thinking')
      const turn = await sendVoice(cap.blob, on)
      if (!on()) return
      if (turn.state === 'failed') { setLive(null); return } // the chat shows what went wrong, with Retry
      if (turn.needsTap) {
        // A purchase or a change is never saved by voice: go back to the chat, where the card is waiting.
        liveRun.current++
        setLive(null)
        void speak(langRef.current === 'ml' || hasMalayalam(turn.heard) ? 'കാർഡ് പരിശോധിച്ച ശേഷം സേവ് അമർത്തുക.' : 'Please check the card, then tap to save.')
        return
      }
      const end = turn.speech ? await turn.speech : null
      if (!on()) return
      // Not understood, or paused by a call or headphones: wait for a tap instead of looping (each turn uses the paid voice service).
      if (turn.state !== 'ok' || !turn.heard || end === 'stopped' || end === 'blocked') { setLive('paused'); return }
      setLive('starting')
      await wait(300) // let the room echo of the last word fade
    }
  }
  const startLive = () => { setCaption({ heard: '', reply: '' }); void runLive() }
  // Another app or tab is in front: never keep the mic on in the background.
  useEffect(() => {
    if (live === null) return
    const onHide = () => {
      if (!document.hidden) return
      liveRun.current++
      cancelRecording()
      player.stop()
      setLive('paused')
    }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [live, cancelRecording, player])

  const confirm = async (id: number, token: string) => {
    if (confirming.current.has(id)) return
    confirming.current.add(id)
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
    } finally {
      confirming.current.delete(id)
    }
  }

  // Follow-up chips show only under the newest answer card, until the user asks something else.
  const lastData = (() => {
    for (let k = msgs.length - 1; k >= 0; k--) {
      const m = msgs[k]!
      if (m.role === 'data') return m
      if (m.role === 'user') return undefined
    }
    return undefined
  })()
  // Desktop start screen: the composer sits in the middle under the greeting; once a chat starts it moves to the bottom.
  const hero = bp === 'desktop' && msgs.length === 0
  const livePhase: LivePhase | null = live && (recording ? 'listening' : speaking ? 'speaking' : live)
  const composer = livePhase ? (
    <LiveVoice
      variant={bp === 'phone' ? 'full' : 'bar'}
      phase={livePhase}
      level={level}
      heard={caption.heard}
      reply={caption.reply}
      step={busy ? status : livePhase === 'thinking' && caption.reply ? 'Preparing the voice' : ''}
      onMain={() => (recording ? stopRecording() : void runLive())}
      onEnd={endLive}
    />
  ) : (
    <ChatInput
      value={text}
      onChange={setText}
      onSend={() => void send(text)}
      busy={busy}
      recording={recording}
      level={level}
      seconds={seconds}
      onMic={() => void startRecording()}
      onStop={stopRecording}
      onCancel={cancelRecording}
      onLive={startLive}
      onQuick={(q) => (q.endsWith(' ') ? setText(q) : void send(q))}
      variant={bp === 'phone' ? 'card' : 'row'}
    />
  )
  const voiceState: VoiceState = live ? 'idle' : recording ? 'listening' : voiceError ? 'error' : busy ? 'thinking' : speaking ? 'speaking' : 'idle'

  return (
    <div data-testid="assistant-page" className="flex h-[calc(100dvh-10rem)] min-h-96 w-full flex-col md:h-[calc(100dvh-5.5rem)]">
      <header className="flex items-center gap-2 pb-3">
        <h1 className="sr-only">Harisree Assistant</h1>
        <div role="group" aria-label="Voice language" className="flex min-w-0 flex-1 gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {LANGS.map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={lang === l.id}
              onClick={() => chooseLang(l.id)}
              className={`min-h-11 whitespace-nowrap rounded-full px-4 text-sm font-semibold transition motion-reduce:transition-none ${lang === l.id ? 'bg-text text-white' : 'bg-surface2 text-text hover:bg-border'}`}
            >
              {l.label}
            </button>
          ))}
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={() => setHistoryOpen(true)} data-testid="assistant-history" aria-label="History" title="History" className="grid size-11 place-items-center rounded-full bg-surface2 text-text hover:bg-border">
            <History className="size-5" aria-hidden />
          </button>
          {msgs.length > 0 && (
            <button type="button" onClick={newChat} data-testid="assistant-new-chat" aria-label="New chat" title="New chat" className="grid size-11 place-items-center rounded-full bg-surface2 text-text hover:bg-border">
              <Plus className="size-5" aria-hidden />
            </button>
          )}
        </div>
      </header>
      <HistoryPanel open={historyOpen} items={historyOpen ? historyItems() : []} currentId={convId} onClose={() => setHistoryOpen(false)} onOpen={openChat} onDelete={removeChat} onNew={newChat} />

      {alertData && (alertData.low_stock.count > 0 || alertData.notifications.length > 0) && (
        <section className="mb-2 rounded-xl border border-border-strong bg-white text-text" data-testid="assistant-alerts" aria-label="Live alerts">
          <button type="button" onClick={() => setAlertsOpen((v) => !v)} aria-expanded={alertsOpen} className="flex min-h-11 w-full items-center gap-2 px-3 text-left">
            <AlertTriangle className="size-4 shrink-0 text-warning" />
            <span className="flex-1 text-sm font-semibold text-text">
              {alertData.low_stock.count > 0 ? `${alertData.low_stock.count} low on stock${alertData.low_stock.out_of_stock ? `, ${alertData.low_stock.out_of_stock} out` : ''}` : `${alertData.notifications.length} alerts`}
            </span>
            <ChevronDown className={`size-5 transition-transform ${alertsOpen ? 'rotate-180' : ''}`} />
          </button>
          {alertsOpen && (
            <ul className="max-h-56 space-y-1 overflow-y-auto px-3 pb-3">
              {alertData.low_stock.items.map((i) => (
                <li key={i.id} className="flex min-h-12 items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate text-text">{i.name} <span className="text-muted">{i.current_stock} / {i.reorder_level} {i.unit ?? ''}</span></span>
                  <Link to={`/purchase/new?items=${i.id}`} className="grid min-h-12 place-items-center px-2 font-semibold text-link">Reorder</Link>
                </li>
              ))}
              {alertData.notifications.map((n) => (
                <li key={n.id} className="flex min-h-12 items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 text-text">{n.title}</span>
                  {n.action_route && <Link to={n.action_route} className="grid min-h-12 place-items-center px-2 font-semibold text-link">Open</Link>}
                </li>
              ))}
              <li><button type="button" onClick={() => { setAlertsOpen(false); void send('What is low on stock and what should I reorder?') }} className="min-h-12 font-semibold text-link">Ask the assistant</button></li>
            </ul>
          )}
        </section>
      )}

      {pushState === 'off' && msgs.length === 0 && (
        <div className="mb-2 flex items-center rounded-xl bg-surface2">
          <button type="button" onClick={() => void turnOnPush()} data-testid="assistant-enable-push" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 text-left text-sm font-semibold text-text">
            <Bell className="size-4 shrink-0" aria-hidden /> <span className="truncate">Turn on phone alerts for low stock</span>
          </button>
          <button type="button" onClick={() => setPushState('on')} aria-label="Hide" className="grid size-11 shrink-0 place-items-center text-muted"><X className="size-4" aria-hidden /></button>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto overscroll-contain pb-2" aria-live="polite" data-testid="assistant-thread">
        {msgs.length === 0 && (
          <div className={hero ? 'my-auto grid gap-6 pb-10' : bp === 'phone' ? 'mt-auto grid gap-5 pb-3' : 'grid gap-3 pt-2'}>
            <div className="grid justify-items-center gap-3">
              <img src="/scenes/voice-assistant.svg" alt="" aria-hidden className={hero ? 'h-44 w-auto' : 'h-32 w-auto'} />
              <h2 className={hero ? 'flex items-center justify-center gap-2 text-3xl font-semibold text-text' : 'flex items-center justify-center gap-2 text-xl font-semibold text-text sm:text-2xl'} data-testid="assistant-greeting">
                <Avatar className="size-8" />
                {firstName ? `How can I help, ${firstName}?` : 'How can I help?'}
              </h2>
            </div>
            {hero && composer}
            <SuggestedPrompts variant={hero ? 'chips' : bp === 'phone' ? 'tiles' : 'groups'} busy={busy || recording || live !== null} onAsk={(q) => void send(q)} onFill={(q) => setText(q)} onRepeat={(s) => void repeatLast(s)} />
          </div>
        )}
        {msgs.map((m) =>
          m.role === 'data' ? (
            <BusinessActionCard key={m.id} tool={m.tool} data={m.data} />
          ) : m.role === 'card' ? (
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
            <div key={m.id} className="rounded-xl bg-surface2 p-4" data-testid="assistant-confirm">
              <p className="text-base font-semibold text-text">{m.summary}</p>
              <p className="pb-3 text-sm text-muted">Nothing changes until you confirm.</p>
              {m.error && <p role="alert" className="pb-3 text-sm font-semibold text-error" data-testid="assistant-confirm-error">{m.error}</p>}
              {m.state === 'done' ? <p className="font-semibold text-success">Confirmed</p> : m.state === 'cancelled' ? <p className="font-semibold text-muted">Cancelled. Nothing was changed.</p> : (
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
            <div key={m.id} className={m.role === 'user' ? 'flex justify-end' : 'flex items-end justify-start gap-2'}>
              {m.role === 'bot' && <Avatar className="mb-1 size-7" />}
              <p className={`max-w-[85%] lg:max-w-[75%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-base ${m.role === 'user' ? 'bg-primary text-white' : 'bg-surface2 text-text'}`}>{m.text}</p>
              {m.role === 'bot' && (
                <button type="button" aria-label="Read aloud" disabled={recording || live !== null} onClick={() => void speak(m.text, m.audio ? { b64: m.audio } : undefined)} className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface2 disabled:opacity-40"><Volume2 className="size-5" aria-hidden /></button>
              )}
            </div>
          ),
        )}
        <VoiceStatus state={voiceState} level={level} error={voiceError ?? undefined} onStop={player.stop} onRetry={() => { if (lastBlob.current) void sendVoice(lastBlob.current) }} onDismiss={() => setVoiceError(null)} />
        {busy && !recording && live === null && <ThinkingBubble step={status} />}
        {lastData && !busy && !recording && live === null && <FollowUps tool={lastData.tool} onAsk={(q) => void send(q)} />}
        <div ref={endRef} />
      </div>

      {!hero && <div className="pt-2">{composer}</div>}
    </div>
  )
}
