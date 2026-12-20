/** Port of shared/widgets/inline_search_field.dart + party_inline_suggest_field.dart (typeahead with an action row). */
import { clsx } from 'clsx'
import { X } from '@/ui/icons'
import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { catalogFuzzyScore } from '@/lib/fuzzy'

export interface PickItem { id: string; label: string; subtitle?: string; search?: string }

export function SearchPick({
  label, placeholder, items, value, onPick, onClear, action, error, status, max = 12, required, testId, priorityIds,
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
}) {
  const [text, setText] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const id = useId()
  const box = useRef<HTMLDivElement>(null)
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
  return (
    <div className="flex flex-col gap-1.5" ref={box} data-testid={testId}
      onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) { setOpen(false); setText(null) } }}>
      <label htmlFor={id} className="px-0.5 text-[13px] font-semibold text-body">{label}{required && <span className="text-error"> *</span>}</label>
      <div className="relative">
        <input
          id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-invalid={!!error || undefined} autoComplete="off"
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
            } else if (e.key === 'Escape') { setOpen(false); setText(null) }
          }}
          className={clsx('min-h-12 w-full rounded-xl border bg-surface2 px-4 pr-12 text-base font-medium text-text placeholder:text-disabled focus:border-primary focus:bg-card focus:ring-2 focus:ring-primary/20 focus:outline-none',
            error ? 'border-error bg-card ring-2 ring-error/15' : 'border-transparent')}
        />
        {onClear && value && (
          <button type="button" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => { onClear(); setText(null) }}
            className="absolute inset-y-0 right-2 my-auto grid size-10 place-items-center rounded-full text-muted hover:bg-surface2"><X className="size-5" /></button>
        )}
        {open && rows > 0 && (
          <ul id={`${id}-list`} role="listbox" className="absolute z-30 mt-1 max-h-80 w-full overflow-auto rounded-md border border-border bg-card shadow-lg">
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
      {error ? <p role="alert" className="text-base text-error">{error}</p> : status}
    </div>
  )
}
