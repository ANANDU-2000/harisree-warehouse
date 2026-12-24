/** What a live talk shows: the form filling in, a report, or the words. Whole screen on a phone; on wider screens a panel on the right, so the page stays usable. */
import { clsx } from 'clsx'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { PurchaseCard } from '@/features/assistant/PurchaseCard'
import { ReportBlocks } from '@/features/assistant/ReportBlocks'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, formatQty, toast, type Breakpoint } from '@/ui'
import { Check, ChevronDown, X } from '@/ui/icons'
import { closePanel, editForm, endTalk, hush, saveCountByTap, savedByTap, undoSaved, useTalk, type CountForm, type TalkPhase } from './liveTalk'
import { Orb, type OrbState } from './Orb'

export const STATE_WORD: Record<TalkPhase, string> = { off: 'Tap to talk', starting: 'Connecting…', listening: 'Listening', thinking: 'Working…', speaking: 'Speaking' }
export const STATE_ORB: Record<TalkPhase, OrbState> = { off: 'idle', starting: 'thinking', listening: 'listening', thinking: 'thinking', speaking: 'speaking' }
const plural = (q: number, u: string) => `${formatQty(q)} ${q === 1 ? u : u === 'box' ? 'boxes' : u === 'kg' ? u : `${u}s`}`

function CountBox({ bid, c }: { bid: string; c: CountForm }) {
  const [busy, setBusy] = useState(false)
  const save = async () => { setBusy(true); try { await saveCountByTap(bid, c) } catch (e) { toast.error(friendlyApiError(e)); setBusy(false) } }
  const gap = c.was - c.qty
  return (
    <div className="grid gap-3 rounded-2xl border border-border bg-card p-4" data-testid="live-count">
      <p className="text-[13px] font-semibold text-muted">Stock count</p>
      <p className="text-lg leading-6 font-bold text-text">{c.item}</p>
      <dl className="flex justify-between gap-4">
        <div><dt className="text-[13px] text-muted">Counted</dt><dd key={c.qty} className="field-new text-2xl font-bold text-text">{plural(c.qty, c.unit)}</dd></div>
        <div><dt className="text-[13px] text-muted">App had</dt><dd className="text-2xl font-bold text-text">{plural(c.was, c.unit)}</dd></div>
      </dl>
      {Math.abs(gap) > 0.001 && <p className="text-[15px] font-semibold text-text">{plural(Math.abs(gap), c.unit)} {gap > 0 ? 'sold or missing' : 'extra'}</p>}
      {c.needsTap && <p role="alert" className="rounded-xl bg-warning-bg px-3 py-2 text-sm font-semibold text-warning">This is far more than before. Check it, then press Save.</p>}
      <div className="flex gap-2"><Button variant="secondary" onClick={closePanel} disabled={busy} className="min-h-12 flex-1">Cancel</Button><Button onClick={() => void save()} disabled={busy} className="min-h-12 flex-1" data-testid="live-count-save">{busy ? 'Saving…' : 'Save'}</Button></div>
    </div>
  )
}

function SavedBox({ bid }: { bid: string }) {
  const saved = useTalk((s) => s.saved)!
  const [left, setLeft] = useState(10)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const t = window.setInterval(() => setLeft(Math.max(0, Math.ceil((saved.until - Date.now()) / 1000))), 250)
    return () => window.clearInterval(t)
  }, [saved])
  const undo = async () => { setBusy(true); try { await undoSaved(bid, saved.undo!) } catch (e) { toast.error(friendlyApiError(e)) } finally { setBusy(false) } }
  return (
    <div role="status" data-testid="live-saved" className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-success-bg text-success"><Check className="size-5" aria-hidden /></span>
      <p className="min-w-0 flex-1 text-[15px] font-semibold text-text">{saved.text}</p>
      {saved.undo && left > 0 && <Button variant="secondary" onClick={() => void undo()} disabled={busy} data-testid="live-undo" className="min-h-12 shrink-0">Undo {left}</Button>}
    </div>
  )
}

export function LivePanel({ bid, bp, onTalk }: { bid: string; bp: Breakpoint; onTalk: () => void }) {
  const nav = useNavigate()
  const s = useTalk()
  const phone = bp === 'phone'
  const on = s.phase !== 'off'
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest?.('dialog')) closePanel() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  const form = s.card ?? s.count
  const main = () => (s.phase === 'speaking' ? hush() : on ? endTalk(form ? 'I stopped listening. Tap the circle to go on.' : '') : onTalk())
  const mins = s.secondsLeft != null && s.secondsLeft <= 300 && on ? `${Math.max(1, Math.ceil(s.secondsLeft / 60))} min left today` : ''
  const words = !!(s.heard || s.reply)
  const small = !!(form || s.report || s.saved)
  return (
    <section
      role="dialog" aria-modal={phone} aria-label="Live talk" data-testid="live-panel" data-phase={s.phase}
      className={clsx('fixed z-40 flex flex-col bg-white', phone ? 'inset-0' : 'inset-y-0 right-0 w-[400px] border-l border-border shadow-[-8px_0_24px_-16px_rgb(0_0_0/0.25)]')}
    >
      <header className="flex h-14 shrink-0 items-center gap-1 px-2 pt-[env(safe-area-inset-top)]">
        {phone && on && !form && <button type="button" onClick={() => useTalk.setState({ open: false })} aria-label="Make small, keep talking" className="grid size-11 place-items-center rounded-full text-text"><ChevronDown className="size-6" aria-hidden /></button>}
        <span className="min-w-0 flex-1 px-2 text-[15px] font-semibold text-muted" data-testid="live-left">{mins}</span>
        <button type="button" onClick={() => { closePanel(); void nav('/assistant') }} className="min-h-11 rounded-full px-3 text-[15px] font-semibold text-link">Type instead</button>
        <button type="button" autoFocus onClick={closePanel} aria-label="End live talk" data-testid="live-close" className="grid size-11 place-items-center rounded-full bg-surface2 text-text"><X className="size-5" aria-hidden /></button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 py-2">
        {s.saved && <SavedBox bid={bid} />}
        {s.card && <PurchaseCard key={s.card.request_id} bid={bid} initial={s.card} onSaved={savedByTap} onDismiss={closePanel} live={{ card: s.card, needsTap: s.needsTap, onEdit: (d) => editForm(bid, d) }} />}
        {s.count && <CountBox key={s.count.tap_code} bid={bid} c={s.count} />}
        {s.report && !form && <ReportBlocks key={s.report.title + s.report.period} report={s.report} />}
        {!small && <div className="my-auto grid gap-4 px-3 text-center">
          {s.heard && <p className="text-lg text-muted" data-testid="live-heard">{s.heard}</p>}
          {s.reply && <p className="text-2xl leading-snug font-medium text-text" data-testid="live-reply">{s.reply}</p>}
          {!words && <p className="text-lg leading-7 text-muted">{on ? <>Ask about stock or purchases.<br />Or say what you bought.</> : ''}</p>}
        </div>}
      </div>
      <footer className="grid shrink-0 justify-items-center gap-2 px-5 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {small && words && <p className="line-clamp-3 text-center text-base leading-6 text-text" data-testid="live-caption">{s.reply || <span className="text-muted">{s.heard}</span>}</p>}
        <button type="button" onClick={main} disabled={s.phase === 'starting'} aria-label={s.phase === 'speaking' ? 'Stop talking and listen' : on ? 'Stop listening' : 'Talk'} data-testid="live-circle" className="rounded-full p-1"><Orb state={STATE_ORB[s.phase]} level={s.level} size={small ? 64 : phone ? 132 : 96} /></button>
        <p role="status" aria-live="polite" data-testid="live-state" className="min-h-6 text-center text-base font-semibold text-text">{!on && s.note ? s.note : STATE_WORD[s.phase]}</p>
      </footer>
    </section>
  )
}
