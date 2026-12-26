/** Port of shared/widgets/inline_search_field.dart + party_inline_suggest_field.dart (typeahead with an action row). */
import { clsx } from 'clsx'
import { X } from '@/ui/icons'
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { catalogFuzzyScore } from '@/lib/fuzzy'

export interface PickItem { id: string; label: string; subtitle?: string; search?: string }

/** Gap between the field and its list, and the margin kept from the edge of the visible screen (px). */
const GAP = 4
const EDGE = 8
/** Below this much room under the field, the list opens above it if there is more room there. */
const MIN_BELOW = 160
const MAX_H = 320

/**
 * Where the suggestion list goes. It is drawn `position: fixed` so no scrolling sheet body or card can clip it,
 * and it is capped to the visible screen (`visualViewport`, so the phone keyboard is left out).
 */
export function placeList(field: { top: number; bottom: number; left: number; width: number }, view: { top: number; height: number }) {
  const below = view.top + view.height - field.bottom - GAP - EDGE
  const above = field.top - view.top - GAP - EDGE
  const up = below < MIN_BELOW && above > below
  const maxHeight = Math.max(96, Math.min(MAX_H, up ? above : below))
  return up
    ? { up, left: field.left, width: field.width, maxHeight, bottom: field.top - GAP }
    : { up, left: field.left, width: field.width, maxHeight, top: field.bottom + GAP }
}

export function SearchPick({
  label, placeholder, items, value, onPick, onClear, action, error, status, max = 12, required, testId, priorityIds, autoFocus,
}: {
  label: string
  placeholder: string
  items: PickItem[]
  value: string
  onPick: (it: PickItem) => void
  onClear?: () => void
  action?: { label: string; onClick: () => void }
  error?: string | null
  status?: ReactNode
  max?: number
  required?: boolean
  testId?: string
  priorityIds?: string[]
  autoFocus?: boolean
}) {
  const [text, setText] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  // "search" in the id and name, and type=search, keep iOS Safari from offering "AutoFill Contact" on a typeahead.
  const id = `search-${useId().replace(/[^\w-]/g, '')}`
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const shown = text ?? value
  const results = useMemo(() => {
    const q = (text ?? '').trim()
    const pri = new Map((priorityIds ?? []).map((p, i) => [p, i]))
    if (!q) return [...items].sort((a, b) => (pri.get(a.id) ?? 99) - (pri.get(b.id) ?? 99)).slice(0, max)
    return items
      .map((it) => ({ it, s: catalogFuzzyScore(q, it.search ?? it.label) }))
      .filter((r) => r.s >= 42)
      .sort((a, b) => b.s - a.s || (pri.get(a.it.id) ?? 99) - (pri.get(b.it.id) ?? 99))
      .slice(0, max)
      .map((r) => r.it)
  }, [items, text, max, priorityIds])
  const pick = (it: PickItem) => { onPick(it); setText(null); setOpen(false) }
  const rows = results.length + (action ? 1 : 0)
  const showList = open && rows > 0
  const place = useCallback(() => {
    const el = list.current, field = input.current
    if (!el || !field) return
    const r = field.getBoundingClientRect()
    const vv = window.visualViewport
    const p = placeList(r, { top: vv?.offsetTop ?? 0, height: vv?.height ?? window.innerHeight })
    el.style.left = `${p.left}px`
    el.style.width = `${p.width}px`
    el.style.maxHeight = `${p.maxHeight}px`
    el.style.top = ''
    el.style.bottom = ''
    if (p.top != null) el.style.top = `${p.top}px`
    else el.style.top = `${p.bottom! - Math.min(el.scrollHeight, p.maxHeight)}px`
    // A blurred or transformed ancestor (glass sheets) makes "fixed" relative to it: measure and correct the offset.
    const got = el.getBoundingClientRect()
    const wantTop = p.top ?? p.bottom! - got.height
    const dx = got.left - p.left, dy = got.top - wantTop
    if (Math.abs(dx) > 0.5) el.style.left = `${p.left - dx}px`
    if (Math.abs(dy) > 0.5) el.style.top = `${parseFloat(el.style.top) - dy}px`
    el.dataset.side = p.up ? 'above' : 'below'
  }, [])
  useLayoutEffect(() => {
    if (!showList) return
    place()
    const vv = window.visualViewport
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    vv?.addEventListener('resize', place)
    vv?.addEventListener('scroll', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      vv?.removeEventListener('resize', place)
      vv?.removeEventListener('scroll', place)
    }
  }, [showList, results, place])
  return (
    <div className="flex flex-col gap-1.5" ref={box} data-testid={testId}
      onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) { setOpen(false); setText(null) } }}>
      <div className="fbox relative">
        <label htmlFor={id}>{label}{required && <span className="text-error"> *</span>}</label>
        <input
          // The attribute (not React's autoFocus) is what a <dialog> looks for when it opens.
          ref={(el) => { input.current = el; if (el && autoFocus) el.setAttribute('autofocus', '') }}
          id={id} name={id} type="search" enterKeyHint="search" role="combobox" aria-expanded={showList} aria-controls={`${id}-list`} aria-autocomplete="list"
          aria-invalid={!!error || undefined} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} data-form-type="other" data-lpignore="true"
          placeholder={placeholder} value={shown}
          onFocus={() => { setOpen(true); setActive(0) }}
          onChange={(e) => { setText(e.target.value); setOpen(true); setActive(0) }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(rows - 1, a + 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)) }
            else if (e.key === 'Enter' && open) {
              e.preventDefault()
              if (active < results.length) pick(results[active]!)
              else if (action) { setOpen(false); action.onClick() }
            } else if (e.key === 'Escape') {
              // With the list open, Esc closes only the list (not the sheet, and no native clear of a search field).
              if (showList) e.preventDefault()
              setOpen(false); setText(null)
            }
          }}
          className="field has-suffix appearance-none [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
        />
        {onClear && value && (
          <button type="button" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => { onClear(); setText(null) }}
            className="absolute inset-y-0 right-2 my-auto grid size-10 place-items-center rounded-full text-muted hover:bg-surface2"><X className="size-5" /></button>
        )}
        {showList && (
          <ul ref={list} id={`${id}-list`} role="listbox"
            className="fixed z-50 max-h-80 overflow-y-auto overscroll-contain rounded-xl border-[1.5px] border-field-border bg-glass-solid shadow-xl glass-blur">
            {results.map((it, i) => (
              <li key={it.id} role="option" aria-selected={i === active} tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()} onClick={() => pick(it)}
                className={clsx('cursor-pointer px-4 py-2.5', i === active && 'bg-primary-soft')}>
                <div className="font-semibold text-text">{it.label}</div>
                {it.subtitle && <div className="text-sm text-muted">{it.subtitle}</div>}
              </li>
            ))}
            {action && (
              <li role="option" aria-selected={active === results.length} tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()} onClick={() => { setOpen(false); action.onClick() }}
                className={clsx('cursor-pointer border-t border-border px-4 py-3 font-bold text-primary', active === results.length && 'bg-primary-soft')}>
                {action.label}
              </li>
            )}
          </ul>
        )}
      </div>
      {error ? <p role="alert" className="px-0.5 text-sm font-medium text-error">{error}</p> : status}
    </div>
  )
}
