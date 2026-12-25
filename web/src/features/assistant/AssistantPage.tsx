/** Harisree Assistant: chat over the backend agent (POST /agent/chat, NDJSON). Writes are only proposed; the user taps Confirm. */
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, HelpCircle, History, MoreVertical, Plus, Volume2, X } from '@/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { ApiError, api, apiStream, bizPath } from '@/api/client'
import { useBusinessId, useSession } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { holdSounds } from '@/lib/feedback'
import { recordingToWav } from '@/lib/wav'
import { hasHistory } from '@/shell/titleHooks'
import { useStartTalk } from '@/features/advisor/AdvisorHost'
import { clearLog, closePanel, useTalk } from '@/features/advisor/liveTalk'
import { Orb } from '@/features/advisor/Orb'
import { ChangeCard, type ChangeCardData } from './ChangeCard'
import { screenBefore } from '@/features/advisor/screenFacts'
import { Button, Input, toast, useBreakpoint } from '@/ui'
import { PurchaseCard, type Card } from './PurchaseCard'
import { BusinessActionCard, FollowUps } from './BusinessActionCard'
import { ChatInput } from './ChatInput'
import { fetchChat, fetchChats, putChat, removeServerChat, type ServerChat } from './chatApi'
import { deleteChat, latestChatId, listChats, loadChat, localChats, newChatId, saveChat, type ChatSummary } from './chatStore'
import { HistoryPanel } from './HistoryPanel'
import { LiveVoice, type LivePhase } from './LiveVoice'
import { ItemCard } from './ItemCard'
import type { ItemCardData } from './itemDraft'
import { useGuide } from '@/features/guide/guide'
import { LangSwitch } from '@/features/guide/LangSwitch'
import { Rich } from './Rich'
import { hasMalayalam, word } from './words'
import { ReportBlocks, type Report } from './ReportBlocks'
import { SuggestedPrompts } from './SuggestedPrompts'
import { useRecorder, type Capture } from './useRecorder'
import { createVoicePlayer, type SpeakEnd } from './voicePlayer'
import { ThinkingBubble, VoiceStatus, type VoiceState } from './VoiceStatus'

type AgentEvent =
  | { type: 'card'; tool: string; card: Card | ItemCardData | ChangeCardData; say?: string }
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
  | { id: number; role: 'items'; card: ItemCardData; dismissed?: boolean }
  | { id: number; role: 'change'; card: ChangeCardData; dismissed?: boolean }
  | { id: number; role: 'data'; tool: string; data: Record<string, unknown>; said?: string }


/** How a turn ended. heard: the server understood the recording. needsTap: a card is waiting for the person. */
type TurnResult = { state: 'ok' | 'failed' | 'replaced'; heard: string; needsTap: boolean; speech: Promise<SpeakEnd> | null }
const wait = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms))

const TOOL_LABEL: Record<string, string> = {
  report: 'Preparing the report',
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
  const lang = useGuide((s) => s.lang)
  const w = (x: string) => word(x, lang)
  const bid = useBusinessId()
  const bp = useBreakpoint()
  const profile = useSession((s) => s.profile) as { full_name?: string | null; name?: string | null } | null
  const firstName = (profile?.full_name ?? profile?.name ?? '').trim().split(/\s+/)[0] ?? ''
  const qc = useQueryClient()
  const nav = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [repeating, setRepeating] = useState(false)
  const [supplier, setSupplier] = useState('')
  const userId = String((profile as { id?: string | null } | null)?.id ?? 'me')
  const [convId, setConvId] = useState<string>(() => latestChatId(userId, bid) ?? newChatId())
  const [msgs, setMsgs] = useState<Msg[]>(() => loadChat<Msg>(userId, bid, convId))
  const [historyOpen, setHistoryOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const confirming = useRef(new Set<number>()) // confirm prompts with a save in flight: a second tap must not save twice
  const { recording, level, start: startMic, stop: stopRecording, cancel: cancelRecording, active: micActive } = useRecorder()
  const [speaking, setSpeaking] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const lastBlob = useRef<Blob | null>(null)
  const [player] = useState(() => createVoicePlayer(setSpeaking))
  const voiceWarned = useRef(false)
  // Live conversation: null when off. `liveRun` changes whenever it is ended or interrupted, so an older loop stops by itself.
  const [live, setLive] = useState<LivePhase | null>(null)
  const [caption, setCaption] = useState({ heard: '', reply: '' })
  const liveRun = useRef(0)
  const starting = useRef(false)
  const nextId = useRef(msgs.reduce((n, m) => Math.max(n, m.id), 0) + 1)
  const endRef = useRef<HTMLDivElement>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (msgs.length === 0 && !status) return
    // The newest question goes to the top of the screen, so a long report is read from its first line. Short answers simply end at the bottom.
    const asked = threadRef.current?.querySelectorAll('[data-from="user"]')
    const last = asked?.[asked.length - 1]
    if (last) last.scrollIntoView({ block: 'start' })
    else endRef.current?.scrollIntoView({ block: 'end' })
  }, [msgs, status])
  useEffect(() => () => {
    liveRun.current++
    abortRef.current?.abort()
    player.stop()
  }, [player])
  // Alert beeps and button sounds stay quiet while the mic or the voice is on.
  const voiceOn = recording || speaking || live !== null
  useEffect(() => { holdSounds(voiceOn); return () => holdSounds(false) }, [voiceOn])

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
      .flatMap((m): { role: 'user' | 'assistant'; content: string }[] => (m.role === 'user' ? [{ role: 'user', content: m.text }] : m.role === 'bot' ? [{ role: 'assistant', content: m.text }] : m.role === 'data' && m.said ? [{ role: 'assistant', content: m.said }] : []))
      .slice(-8)
      .map((m) => ({ ...m, content: m.content.slice(0, 900) }))
  }, [msgs])

  type NewMsg = Msg extends infer M ? (M extends Msg ? Omit<M, 'id'> : never) : never
  const push = (m: NewMsg): number => {
    const id = nextId.current++
    setMsgs((x) => [...x, { ...m, id } as Msg])
    return id
  }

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
    let report: number | null = null // a report card shows its own sentence; it is not repeated as a bubble
    /** The text is on screen: the mic and the box are free again while the voice reply is still being made. */
    const unlock = () => { if (abortRef.current === ctrl) { setBusy(false); setStatus('') } }
    // Never talk while the mic is on: the assistant would hear itself.
    const talk = (audio?: { b64: string; mime?: string }) => { if (bot && !micActive() && mayTalk()) out.speech = speak(bot.text, audio) }
    try {
      for await (const ev of apiStream<AgentEvent>(path, body, ctrl.signal)) {
        if (ctrl.signal.aborted) break // lines already received for a turn that was replaced
        if (ev.type === 'tool') setStatus(TOOL_LABEL[ev.tool] ?? 'Working')
        else if (ev.type === 'transcript') { out.heard = ev.text; push({ role: 'user', text: ev.text }); setCaption({ heard: ev.text, reply: '' }); setStatus('Thinking') }
        else if (ev.type === 'text') {
          const rid = report
          if (rid !== null) setMsgs((x) => x.map((m) => (m.id === rid && m.role === 'data' ? { ...m, said: ev.text } : m)))
          bot = { text: ev.text, id: rid ?? push({ role: 'bot', text: ev.text }) }; setCaption((c) => ({ ...c, reply: ev.text })); unlock() }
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
        else if (ev.type === 'data') { const id = push({ role: 'data', tool: ev.tool, data: ev.data }); if (ev.tool === 'report') report = id }
        else if (ev.type === 'card') { out.needsTap = true; push('action' in ev.card ? { role: 'change', card: ev.card } : ev.tool === 'create_item' ? { role: 'items', card: ev.card as ItemCardData } : { role: 'card', card: ev.card as Card }); if (ev.say) push({ role: 'bot', text: ev.say }); unlock() }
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
    closePanel()
    cancelRecording()
    setText('')
    push({ role: 'user', text: message })
    await runTurn(bizPath(bid, '/agent/chat'), { message, history: historyRef.current, screen: screenBefore(), lang }, false, beginTurn('Thinking'))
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
    const seen = screenBefore()
    if (seen) fd.append('screen', JSON.stringify(seen))
    return runTurn(`${bizPath(bid, '/agent/voice')}?lang=auto&reply=${lang}`, fd, true, ctrl, mayTalk)
  }

  /** The mic is never locked: opening it silences the reply at once and replaces a turn that is still running. */
  const openMic = (onOpen?: () => void): Promise<Capture> => {
    player.stop()
    return startMic({
      auto: true,
      onOpen: () => {
        abortRef.current?.abort()
        setBusy(false)
        setStatus('')
        setVoiceError(null)
        onOpen?.()
      },
    })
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
      const cap = await openMic(() => { if (on()) setLive('listening') })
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
        void speak(lang === 'ml' || hasMalayalam(turn.heard) ? 'കാർഡ് പരിശോധിച്ച ശേഷം സേവ് അമർത്തുക.' : 'Please check the card, then tap to save.')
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
  const talk = useStartTalk()
  const startLive = () => {
    if (starting.current) return // a quick double tap: the first one is already opening the mic
    starting.current = true
    window.setTimeout(() => { starting.current = false }, 800)
    setCaption({ heard: '', reply: '' })
    void talk(() => void runLive())
  }
  // Sent here from another page because live voice is not possible: go on with record-and-send.
  const loc = useLocation()
  const asked = useRef((loc.state as { talk?: boolean } | null)?.talk === true)
  useEffect(() => {
    if (!asked.current) return
    asked.current = false
    void nav('.', { replace: true, state: null })
    void runLive()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // What was said in a live talk, on any page, is kept in this chat.
  const said = useTalk((s) => s.log)
  useEffect(() => {
    if (!said.length) return
    clearLog()
    for (const e of said) push(e.role === 'report' ? { role: 'data', tool: 'report', data: e.report as unknown as Record<string, unknown>, said: e.report.say[lang === 'ml' || said.some((x) => x.role === 'user' && hasMalayalam(x.text)) ? 'ml' : 'en'] } : e)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [said])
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
      push({ role: 'bot', text: out?.result?.note ?? w('Done. Saved.') })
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
  const lastReport = msgs.reduce((n, m) => (m.role === 'data' && m.tool === 'report' ? m.id : n), 0) // older answers fold to one line
  const hero = bp !== 'phone' && msgs.length === 0 // wide start screen: the message line sits in the middle
  const livePhase: LivePhase | null = live && (recording ? 'listening' : speaking ? 'speaking' : live)
  const composer = livePhase ? (
    <LiveVoice
      variant={bp === 'phone' ? 'full' : 'bar'}
      phase={livePhase}
      level={level}
      heard={caption.heard}
      reply={caption.reply}
      step={busy ? w(status) : livePhase === 'thinking' && caption.reply ? w('Preparing the voice') : ''}
      onMain={() => (recording ? stopRecording() : void runLive())}
      onEnd={endLive}
    />
  ) : (
    <ChatInput
      value={text}
      onChange={setText}
      onSend={() => void send(text)}
      busy={busy}
      onStart={() => setText('I bought ')}
      onRepeat={() => setRepeating(true)}
      onLive={startLive}
    />
  )
  const voiceState: VoiceState = live ? 'idle' : voiceError ? 'error' : busy ? 'thinking' : speaking ? 'speaking' : 'idle'

  const repeatForm = repeating && (
    <form className="mb-2 flex items-end gap-2 rounded-2xl border border-border bg-card p-3" onSubmit={(e) => { e.preventDefault(); setRepeating(false); void repeatLast(supplier) }}>
      <div className="min-w-0 flex-1"><Input autoFocus label="Repeat the last purchase from" value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Supplier name" data-testid="assistant-repeat-supplier" /></div>
      <Button type="submit" disabled={busy || !supplier.trim()} data-testid="assistant-repeat" className="min-h-12">Repeat</Button>
      <button type="button" onClick={() => setRepeating(false)} aria-label="Close" className="grid size-12 shrink-0 place-items-center rounded-full text-muted"><X className="size-5" aria-hidden /></button>
    </form>
  )
  const menuItem = 'flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-base font-medium text-text hover:bg-surface2'
  const column = 'mx-auto w-full max-w-3xl px-4'
  return (
    <div data-testid="assistant-page" className="flex min-h-0 w-full flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-1 px-1 tablet:px-3">
        <h1 className="sr-only">Harisree Assistant</h1>
        {bp === 'phone' && <button type="button" onClick={() => (hasHistory() ? nav(-1) : nav('/', { replace: true }))} aria-label="Back" className="grid size-11 place-items-center rounded-full text-text"><ArrowLeft className="size-5" aria-hidden /></button>}
        <span className="flex-1" />
        <LangSwitch />
        <div className="relative" onKeyDown={(e) => { if (e.key === 'Escape') setMenuOpen(false) }}>
          <button type="button" onClick={() => setMenuOpen((v) => !v)} aria-label="Chat menu" aria-haspopup="menu" aria-expanded={menuOpen} data-testid="assistant-menu" className="grid size-11 place-items-center rounded-full text-text hover:bg-surface2"><MoreVertical className="size-5" aria-hidden /></button>
          {menuOpen && (
            <>
              <button type="button" aria-label="Close menu" tabIndex={-1} onClick={() => setMenuOpen(false)} className="fixed inset-0 z-20 cursor-default" />
              <div role="menu" className="absolute top-12 right-0 z-30 w-52 rounded-2xl border border-border bg-card p-1.5 shadow-lg" onClick={() => setMenuOpen(false)}>
                <button type="button" role="menuitem" onClick={newChat} data-testid="assistant-new-chat" className={menuItem}><Plus className="size-5" aria-hidden /> {w('New chat')}</button>
                <button type="button" role="menuitem" onClick={() => setHistoryOpen(true)} data-testid="assistant-history" className={menuItem}><History className="size-5" aria-hidden /> {w('Earlier chats')}</button>
                <button type="button" role="menuitem" onClick={() => useGuide.getState().open('assistant')} data-testid="assistant-guide" className={menuItem}><HelpCircle className="size-5" aria-hidden /> {w('How to use this')}</button>
              </div>
            </>
          )}
        </div>
      </header>
      <HistoryPanel open={historyOpen} items={historyOpen ? historyItems() : []} currentId={convId} onClose={() => setHistoryOpen(false)} onOpen={openChat} onDelete={removeChat} onNew={newChat} />

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain" aria-live="polite" ref={threadRef} data-testid="assistant-thread">
        <div className={`${column} flex flex-1 flex-col gap-4 pb-4`}>
        {msgs.length === 0 && (
          <div className="my-auto grid gap-6 py-6">
            <div className="grid justify-items-center gap-6">
              <button type="button" onClick={startLive} disabled={busy || live !== null} aria-label="Talk to Harisree" data-testid="assistant-orb" className="rounded-full"><Orb size={bp === 'phone' ? 116 : 128} state={busy ? 'thinking' : 'idle'} /></button>
              <h2 className="text-center text-2xl font-semibold text-text tablet:text-3xl" data-testid="assistant-greeting">{!firstName ? w('How can I help?') : lang === 'ml' ? `${firstName}, എന്താണ് വേണ്ടത്?` : `How can I help, ${firstName}?`}</h2>
            </div>
            {hero && <div className="mx-auto w-full max-w-2xl">{repeatForm}{composer}</div>}
            <SuggestedPrompts busy={busy || live !== null} onAsk={(q) => void send(q)} />
          </div>
        )}
        {msgs.map((m) =>
          m.role === 'data' && m.tool === 'report' ? (
            <ReportBlocks key={m.id} report={m.data as unknown as Report} said={m.said} folded={m.id !== lastReport} onRead={m.said && live === null ? (t) => void speak(t) : undefined} />
          ) : m.role === 'data' ? (
            <BusinessActionCard key={m.id} tool={m.tool} data={m.data} />
          ) : m.role === 'change' ? (
            m.dismissed
              ? <p key={m.id} className="px-1 text-sm font-semibold text-muted">{w('Cancelled. Nothing was saved.')}</p>
              : <ChangeCard key={m.id} bid={bid} initial={m.card} onSaved={(note) => push({ role: 'bot', text: note })} onDismiss={() => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, dismissed: true } as Msg : y)))} />
          ) : m.role === 'items' ? (
            m.dismissed
              ? <p key={m.id} className="px-1 text-sm font-semibold text-muted">{w('Cancelled. Nothing was saved.')}</p>
              : <ItemCard key={m.id} bid={bid} initial={m.card} onSaved={(note) => push({ role: 'bot', text: note })} onDismiss={() => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, dismissed: true } as Msg : y)))} />
          ) : m.role === 'card' ? (
            m.dismissed ? (
              <p key={m.id} className="px-1 text-sm font-semibold text-muted">{w('Cancelled. Nothing was saved.')}</p>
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
              <p className="pb-3 text-sm text-muted">{w('Nothing changes until you confirm.')}</p>
              {m.error && <p role="alert" className="pb-3 text-sm font-semibold text-error" data-testid="assistant-confirm-error">{m.error}</p>}
              {m.state === 'done' ? <p className="font-semibold text-success">{w('Confirmed')}</p> : m.state === 'cancelled' ? <p className="font-semibold text-muted">{w('Cancelled. Nothing was changed.')}</p> : (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => setMsgs((x) => x.map((y) => (y.id === m.id ? { ...y, state: 'cancelled' } as Msg : y)))} disabled={m.state === 'busy'} className="min-h-12 flex-1">{w('Cancel')}</Button>
                  {m.anyway && (
                    <Button variant="secondary" onClick={() => void confirm(m.id, m.anyway as string)} disabled={m.state === 'busy'} className="min-h-12 flex-1">{w('Save anyway')}</Button>
                  )}
                  <Button onClick={() => void confirm(m.id, m.token)} disabled={m.state === 'busy'} className="min-h-12 flex-1">
                    {w(m.state === 'busy' ? 'Saving…' : m.state === 'failed' ? 'Try again' : 'Confirm')}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div key={m.id} data-from={m.role} className={m.role === 'user' ? 'flex justify-end pt-2' : 'flex items-start justify-start gap-1'}>
              {m.role === 'user'
                ? <p className="max-w-[85%] rounded-2xl bg-primary px-4 py-2.5 text-base break-words whitespace-pre-wrap text-white">{m.text}</p>
                : <div className="min-w-0 flex-1 py-1.5"><Rich text={m.text} /></div>}
              {m.role === 'bot' && (
                <button type="button" aria-label="Read aloud" disabled={live !== null} onClick={() => void speak(m.text, m.audio ? { b64: m.audio } : undefined)} className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface2 disabled:opacity-40"><Volume2 className="size-5" aria-hidden /></button>
              )}
            </div>
          ),
        )}
        <VoiceStatus state={voiceState} error={voiceError ? w(voiceError) : undefined} onStop={player.stop} onRetry={() => { if (lastBlob.current) void sendVoice(lastBlob.current) }} onDismiss={() => setVoiceError(null)} />
        {busy && !recording && live === null && <ThinkingBubble step={w(status || 'Thinking')} />}
        {lang === 'en' && lastData && !busy && !recording && live === null && <FollowUps tool={lastData.tool} onAsk={(q) => void send(q)} />}
        <div ref={endRef} />
        </div>
      </div>

      {!hero && <div className={`${column} shrink-0 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]`}>{repeatForm}{composer}</div>}
    </div>
  )
}
