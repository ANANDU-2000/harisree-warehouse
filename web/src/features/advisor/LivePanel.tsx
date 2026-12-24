/** What a live talk shows: the form filling in, a report, or the words. Whole screen on a phone; on wider screens a panel on the right, so the page stays usable. */
import { clsx } from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { ChangeCard } from '@/features/assistant/ChangeCard'
import { ItemCard } from '@/features/assistant/ItemCard'
import { PurchaseCard } from '@/features/assistant/PurchaseCard'
import { ReportBlocks } from '@/features/assistant/ReportBlocks'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, formatQty, toast, type Breakpoint } from '@/ui'
import { Camera, Check, ChevronDown, Mic, Square, X } from '@/ui/icons'
import { closePanel, editChange, makeNew, editForm, editItems, endTalk, hush, photoInTalk, press, saveCountByTap, setHold, skipForm, savedByTap, undoSaved, useTalk, type CountForm, type TalkPhase } from './liveTalk'
import { Orb, type OrbState } from './Orb'
import { spokenParts } from './spokenParts'
import { useWord } from './talkWords'
import { usePageForm } from '@/features/purchase/wizard/store'

export const STATE_WORD: Record<TalkPhase, string> = { off: 'Tap to talk', starting: 'Connecting…', listening: 'Listening', thinking: 'Working…', speaking: 'Speaking' }
export const STATE_ORB: Record<TalkPhase, OrbState> = { off: 'idle', starting: 'thinking', listening: 'listening', thinking: 'thinking', speaking: 'speaking' }
const plural = (q: number, u: string) => `${formatQty(q)} ${q === 1 ? u : u === 'box' ? 'boxes' : u === 'kg' ? u : `${u}s`}`

function CountBox({ bid, c }: { bid: string; c: CountForm }) {
  const w = useWord()
  const [busy, setBusy] = useState(false)
  const save = async () => { setBusy(true); try { await saveCountByTap(bid, c) } catch (e) { toast.error(friendlyApiError(e)); setBusy(false) } }
  const gap = c.was - c.qty
  return (
    <div className="grid gap-3 rounded-2xl border border-border bg-card p-4" data-testid="live-count">
      <p className="text-[13px] font-semibold text-muted">{w('Stock count')}</p>
      <p className="text-lg leading-6 font-bold text-text">{c.item}</p>
      <dl className="flex justify-between gap-4">
        <div><dt className="text-[13px] text-muted">{w('Counted')}</dt><dd key={c.qty} className="field-new text-2xl font-bold text-text">{plural(c.qty, c.unit)}</dd></div>
        <div><dt className="text-[13px] text-muted">{w('App had')}</dt><dd className="text-2xl font-bold text-text">{plural(c.was, c.unit)}</dd></div>
      </dl>
      {Math.abs(gap) > 0.001 && <p className="text-[15px] font-semibold text-text">{plural(Math.abs(gap), c.unit)} {w(gap > 0 ? 'sold or missing' : 'extra')}</p>}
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

const COLOUR = { name: 'font-bold text-link', qty: 'font-bold text-success', money: 'font-bold text-text' } as const
/** What was said, with names, quantities and money standing out. */
function Words({ text, names }: { text: string; names: string[] }) {
  return <>{spokenParts(text, names).map((p, i) => (p.kind ? <b key={i} data-kind={p.kind} className={COLOUR[p.kind]}>{p.text}</b> : <span key={i}>{p.text}</span>))}</>
}
/** Every name that is on the forms and in the report now, and the words they were heard as. */
function namesNow(s: ReturnType<typeof useTalk.getState>): string[] {
  const c = s.card ?? s.waiting?.card
  return [
    c?.supplier.name, c?.broker?.name, c?.terms.broker_name, c?.heard?.supplier, c?.heard?.broker, ...(c?.lines ?? []).flatMap((l) => [l.item.name, l.heard, ...l.item.candidates.map((x) => x.name)]),
    ...(s.items?.lines ?? []).map((l) => l.name), s.count?.item, ...['name', 'supplier', 'broker', 'item', 'new_name'].map((k) => s.change?.values[k]), ...(s.report?.rows ?? []).map((r) => r.title), ...(s.report?.bills ?? []).map((r) => r.title),
  ].filter((n): n is string => typeof n === 'string' && !!n)
}

export function LivePanel({ bid, bp, onTalk }: { bid: string; bp: Breakpoint; onTalk: () => void }) {
  const nav = useNavigate()
  const s = useTalk()
  const phone = bp === 'phone'
  const w = useWord()
  const onPage = usePageForm((x) => x.on)
  /** On the New purchase page the page is the form: the talk is a strip below it, or beside it on a computer. */
  const dock = onPage && bp !== 'desktop'
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!onPage || !root.current) return
    const css = document.documentElement.style, el = root.current
    if (!dock) { css.setProperty('--talk-side', '400px'); return () => { css.removeProperty('--talk-side') } }
    const o = new ResizeObserver(() => css.setProperty('--talk-dock', `${el.offsetHeight}px`))
    o.observe(el)
    return () => { o.disconnect(); css.removeProperty('--talk-dock') }
  }, [onPage, dock])
  const file = useRef<HTMLInputElement>(null)
  const last = s.queue.length === 0 && (!s.waiting || !!s.card)
  const drop = last ? closePanel : skipForm
  const on = s.phase !== 'off'
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement | null)?.closest?.('dialog')) closePanel() }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  const form = s.card ?? s.count ?? s.items ?? s.change
  const main = () => (s.phase === 'speaking' ? hush() : on ? endTalk(form ? 'I stopped listening. Tap the circle to go on.' : '') : onTalk())
  const mins = s.secondsLeft != null && s.secondsLeft <= 300 && on ? `${Math.max(1, Math.ceil(s.secondsLeft / 60))} min left today` : ''
  const words = !!(s.heard || s.reply)
  const small = !!(form || s.report || s.saved)
  const names = namesNow(s)
  return (
    <section
      ref={root} role="dialog" aria-modal={phone && !dock} aria-label="Live talk" data-testid="live-panel" data-phase={s.phase} data-dock={dock || undefined}
      className={clsx('fixed z-40 flex flex-col bg-white', dock ? clsx('inset-x-0 bottom-0 rounded-t-3xl border-t border-border shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.25)]', s.items || s.change || s.count ? 'max-h-[88dvh]' : 'max-h-[56dvh]') : phone ? 'inset-0' : 'inset-y-0 right-0 w-[400px] border-l border-border shadow-[-8px_0_24px_-16px_rgb(0_0_0/0.25)]')}
    >
      <header className={clsx('flex shrink-0 items-center gap-1 px-2', dock ? 'h-12' : 'h-14 pt-[env(safe-area-inset-top)]')}>
        {phone && on && (!form || dock) && <button type="button" onClick={() => useTalk.setState({ open: false })} aria-label="Make small, keep talking" className="grid size-11 place-items-center rounded-full text-text"><ChevronDown className="size-6" aria-hidden /></button>}
        <span className="min-w-0 flex-1 px-2 text-[15px] font-semibold text-muted" data-testid="live-left">{mins}</span>
        <input ref={file} type="file" accept="image/*" multiple hidden data-testid="live-photo" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) void photoInTalk(bid, f).catch((err) => toast.error(friendlyApiError(err))) }} />
        <button type="button" onClick={() => file.current?.click()} disabled={s.reading} aria-label="Photo of a notebook or bill" className="grid size-11 place-items-center rounded-full text-text disabled:opacity-40"><Camera className="size-6" aria-hidden /></button>
        <button type="button" onClick={() => { closePanel(); void nav('/assistant') }} className="min-h-11 rounded-full px-3 text-[15px] font-semibold text-link">{w('Type instead')}</button>
        <button type="button" autoFocus onClick={closePanel} aria-label="End live talk" data-testid="live-close" className="grid size-11 place-items-center rounded-full bg-surface2 text-text"><X className="size-5" aria-hidden /></button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3 py-2">
        {s.reading && <p role="status" className="rounded-2xl bg-primary-soft px-4 py-3 text-[17px] font-semibold text-text">{w('Reading the photo…')}</p>}
        {s.saved && <SavedBox bid={bid} />}
        {s.card && <PurchaseCard key={s.card.request_id} bid={bid} initial={s.card} onSaved={savedByTap} onDismiss={drop} cancel={last ? undefined : 'Skip'} live={{ card: s.card, needsTap: s.needsTap, onEdit: (d) => editForm(bid, d), onMakeNew: (what, name) => makeNew(bid, what, name), page: onPage, onFull: () => void nav('/purchase/new') }} />}
        {s.items && <ItemCard key={s.items.request_id} bid={bid} initial={s.items} onSaved={savedByTap} onDismiss={drop} cancel={last ? undefined : 'Skip'} live={{ card: s.items, needsTap: s.needsTap, onEdit: (d) => editItems(bid, d) }} />}
        {s.change && <ChangeCard key={s.change.action} bid={bid} initial={s.change} onSaved={(t, _to, id) => savedByTap(t, undefined, undefined, id)} onDismiss={drop} live={{ card: s.change, needsTap: s.needsTap, onEdit: (d) => editChange(bid, s.change!.action, d) }} />}
        {s.waiting && !s.card && <p data-testid="live-waiting" className="rounded-2xl bg-surface2 px-4 py-3 text-[15px] leading-5 text-text">{s.waiting.card.supplier.name && <b className="block text-link">{s.waiting.card.supplier.name}</b>}{w('The purchase waits. It comes back after this.')}</p>}
        {s.count && <CountBox key={s.count.tap_code} bid={bid} c={s.count} />}
        {s.report && !form && <ReportBlocks key={s.report.title + s.report.period} report={s.report} />}
        {!small && <div className={clsx('grid gap-4 px-3 text-center', dock ? 'pb-1' : 'pt-[12vh]')}>
          {words && <p className={clsx('text-lg leading-7 text-body', !dock && 'min-h-14')} data-testid="live-heard"><Words text={s.heard} names={names} /></p>}
          {s.reply && <p className="text-2xl leading-snug font-medium text-text" data-testid="live-reply"><Words text={s.reply} names={names} /></p>}
          {!words && <p className="text-lg leading-7 text-muted">{!on ? '' : onPage ? w('Say what you bought. This page fills itself.') : <>{w('Ask about stock or purchases.')}<br />{w('Or say what you bought.')}</>}</p>}
        </div>}
      </div>
      <footer className={clsx('grid shrink-0 justify-items-center gap-2 px-5 pt-2', dock ? 'pb-[max(0.5rem,env(safe-area-inset-bottom))]' : 'pb-[max(1rem,env(safe-area-inset-bottom))]')}>
        {small && words && (
          <div className="grid max-h-[30dvh] w-full gap-1 overflow-y-auto text-center" data-testid="live-caption">
            {s.heard && <p className="text-[15px] leading-5 text-body"><Words text={s.heard} names={names} /></p>}
            {s.reply && <p className="text-xl leading-7 font-semibold text-text"><Words text={s.reply} names={names} /></p>}
          </div>
        )}
        {on && s.offerHold && <div role="status" className="flex w-full items-center gap-2 rounded-2xl bg-primary-soft px-3 py-2" data-testid="live-offer-hold"><p className="min-w-0 flex-1 text-[15px] leading-5 text-text">{w('Noisy here? Hold a button while you speak.')}</p><Button onClick={() => setHold(true)} className="shrink-0">{w('Use it')}</Button></div>}
        <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-2">
          <button type="button" aria-pressed={s.hold} onClick={() => setHold(!s.hold)} data-testid="live-hold-mode" className={clsx('min-h-11 justify-self-start rounded-full px-3 text-[13px] leading-4 font-semibold', s.hold ? 'bg-primary-soft text-primary' : 'text-muted')} style={{ maxWidth: '6.5rem' }}>{w('Noisy shop')}</button>
          <button type="button" onClick={main} disabled={s.phase === 'starting'} aria-label={s.phase === 'speaking' ? 'Stop talking and listen' : on ? 'Stop listening' : 'Talk'} data-testid="live-circle" className="rounded-full p-1"><Orb state={STATE_ORB[s.phase]} level={s.level} size={dock ? 52 : 76} /></button>
          <button type="button" onClick={hush} disabled={s.phase !== 'speaking'} data-testid="live-stop" className={clsx('inline-flex min-h-11 items-center gap-1.5 justify-self-end rounded-full bg-surface2 px-3 text-[15px] font-semibold text-text', s.phase !== 'speaking' && 'invisible')}><Square className="size-4" aria-hidden />{w('Stop')}</button>
        </div>
        <p role="status" aria-live="polite" data-testid="live-state" className="line-clamp-2 min-h-6 text-center text-base font-semibold text-text">{!on && s.note ? s.note : s.phase === 'listening' && s.hold && !s.held ? w('Hold the button and speak') : w(STATE_WORD[s.phase])}</p>
        {on && s.hold && (
          <button
            type="button" data-testid="live-hold" aria-pressed={s.held}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); press(true) }} onPointerUp={() => press(false)} onPointerCancel={() => press(false)}
            onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); press(true) } }} onKeyUp={() => press(false)} onBlur={() => press(false)} onContextMenu={(e) => e.preventDefault()}
            className={clsx('flex min-h-14 w-full touch-none items-center justify-center gap-2 rounded-full text-lg font-bold text-white select-none', s.held ? 'bg-primary-pressed' : 'bg-primary')}
          ><Mic className="size-6" aria-hidden />{w(s.held ? 'Speak now' : 'Hold to talk')}</button>
        )}
      </footer>
    </section>
  )
}
