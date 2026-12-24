import { GuideButton } from '@/features/guide/GuideButton'
import { clsx } from 'clsx'
import { ArrowLeft } from '@/ui/icons'
import { useLocation, useNavigate } from 'react-router'
import { play } from './sound'
import { ArtEmptyBox, ArtNoResults } from './Art'
import { Illustration, type ArtKind } from './Illustrations'
import type { HTMLAttributes, ReactNode } from 'react'

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={clsx('glass rounded-2xl p-3.5 desktop:p-4', className)} {...rest} />
}

export function Chip({ selected, onClick, children }: { selected?: boolean; onClick?: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => { play('tap'); onClick?.() }}
      className={clsx(
        'min-h-10 rounded-full px-4 text-sm font-semibold whitespace-nowrap transition active:scale-[0.96]',
        selected ? 'bg-text text-white' : 'bg-surface2 text-text hover:bg-border',
      )}
    >
      {children}
    </button>
  )
}

/** Two to four views of one list, side by side. */
export function Segmented<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="group" aria-label={label} className={clsx('flex gap-1 rounded-xl bg-surface2 p-1', className)}>
      {options.map(([k, l]) => (
        <button key={k} type="button" aria-pressed={k === value} onClick={() => { play('tap'); onChange(k) }}
          className={clsx('min-h-10 min-w-0 flex-1 truncate rounded-lg px-2 text-sm font-semibold active:opacity-80', k === value ? 'bg-card text-text shadow-sm' : 'text-body')}>{l}</button>
      ))}
    </div>
  )
}

/** Grouped list: one bordered box with hairline rows. */
export function ListCard({ className, ...rest }: HTMLAttributes<HTMLUListElement>) {
  return <ul className={clsx('divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card', className)} {...rest} />
}
/** Two text lines of a list row: bold title, muted detail. */
export function RowText({ title, sub, wrap }: { title: ReactNode; sub?: ReactNode; wrap?: boolean }) {
  return (
    <div className="min-w-0 flex-1">
      <span className={clsx('block text-[15px] font-semibold text-text', wrap ? 'break-words' : 'truncate')}>{title}</span>
      {sub && <span className={clsx('block text-sm text-muted', !wrap && 'truncate')}>{sub}</span>}
    </div>
  )
}
export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="mt-5 mb-2 flex min-h-8 items-center gap-2"><h2 className="min-w-0 flex-1 text-[15px] font-bold text-text">{children}</h2>{action}</div>
}

/** Key numbers in one box split by hairlines: 2 across on phones, all across from tablet up. */
export function StatStrip({ items, className, ...rest }: { items: { label: string; value: ReactNode; tone?: string }[] } & HTMLAttributes<HTMLDListElement>) {
  return (
    <dl className={clsx('grid gap-px overflow-hidden rounded-2xl border border-border bg-border', items.length === 3 ? 'grid-cols-[repeat(3,auto)]' : 'grid-cols-2 tablet:grid-cols-4', className)} {...rest}>
      {items.map((i) => (
        <div key={i.label} className="min-w-0 bg-card px-3.5 py-3">
          <dt className="text-xs font-medium text-muted">{i.label}</dt>
          <dd className={clsx('mt-0.5 leading-6 font-bold', items.length === 3 ? 'text-base whitespace-nowrap tablet:text-lg' : 'text-lg break-words', i.tone ?? 'text-text')}>{i.value}</dd>
        </div>
      ))}
    </dl>
  )
}

type Tone = 'neutral' | 'success' | 'warning' | 'error' | 'info'
const tones: Record<Tone, string> = {
  neutral: 'bg-surface2 text-body',
  success: 'bg-success-bg text-success',
  warning: 'bg-warning-bg text-warning',
  error: 'bg-error-bg text-error',
  info: 'bg-info-bg text-info',
}
export function StatusBadge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={clsx('inline-flex items-center rounded-full px-2.5 py-0.5 text-sm font-semibold', tones[tone])}>{children}</span>
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={clsx('animate-pulse rounded-md bg-surface2', className)} />
}

export function SkeletonList({ rows = 6 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-16 w-full" />
      ))}
    </div>
  )
}

/** Larger friendly scenes (public/scenes) for the kinds that have one; the rest use the small inline art. */
const SCENES: Partial<Record<ArtKind, string>> = { stock: '/scenes/empty-inventory.svg', scan: '/scenes/no-search-results.svg' }

export function EmptyState({ title, message, action, art, scene }: { title: string; message?: string; action?: ReactNode; art?: ArtKind; scene?: string }) {
  const src = scene ?? (art ? SCENES[art] : undefined)
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-center">
      {src ? <img src={src} alt="" className="mb-1 w-44 max-w-[60%]" loading="lazy" /> : art ? <Illustration kind={art} /> : /^no (matches|results)/i.test(title) ? <ArtNoResults className="mb-1" /> : <ArtEmptyBox className="mb-1" />}
      <p className="text-lg font-semibold text-text">{title}</p>
      {message && <p className="max-w-sm text-body">{message}</p>}
      {action}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
      <img src="/scenes/error.svg" alt="" className="w-40 max-w-[55%]" loading="lazy" />
      <p className="max-w-sm text-body">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="min-h-12 rounded-full bg-primary px-6 font-bold text-white">
          Try again
        </button>
      )}
    </div>
  )
}

/** Top-level destinations: no back arrow. Every other page that has no explicit `back` gets one. */
const TOP_LEVEL = new Set(['/home', '/stock', '/reports', '/purchase', '/search', '/contacts', '/notifications', '/staff/home', '/staff/stock', '/staff/scan', '/staff/search'])

function AutoBack() {
  const nav = useNavigate()
  return (
    <button type="button" aria-label="Back" onClick={() => nav(-1)} className="-ml-2 grid size-11 shrink-0 place-items-center rounded-full text-text hover:bg-surface2 active:bg-surface2">
      <ArrowLeft className="size-5" />
    </button>
  )
}

export function PageHeader({ title, subtitle, actions, back }: { title: string; subtitle?: string; actions?: ReactNode; back?: ReactNode }) {
  const path = useLocation().pathname
  if (back === undefined && !TOP_LEVEL.has(path)) back = <AutoBack />
  return (
    <header className="flex flex-wrap items-center gap-x-2 gap-y-1 pb-3">
      {back}
      <div className="min-w-[9rem] flex-1">
        <h1 className="line-clamp-2 break-words text-lg font-bold leading-tight text-text tablet:text-xl">{title}</h1>
        {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      <GuideButton className="grid size-11 shrink-0 place-items-center rounded-full text-body active:bg-surface2 tablet:hidden [main[data-chrome=root]_&]:hidden" />
    </header>
  )
}

/** Form group: titled card, fields stacked with a 12px gap. Use <FieldPair> for two short fields side by side. */
export function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="form-grid rounded-2xl py-1 tablet:glass tablet:p-4">
      <h2 className="text-[13px] font-bold tracking-wide text-muted uppercase">{title}</h2>
      {children}
    </section>
  )
}
export function FieldPair({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-3">{children}</div>
}
/** Save bar: pinned above the phone bottom nav, at the viewport bottom on larger screens. */
export function StickyActions({ children }: { children: ReactNode }) {
  return (
    <>
      <div aria-hidden className="h-16 shrink-0 tablet:hidden" />
      <div className="fixed inset-x-0 bottom-[var(--nav-h,0px)] z-10 flex gap-2 border-t border-border bg-card px-4 py-3 tablet:sticky tablet:inset-x-auto tablet:bottom-0 tablet:justify-end tablet:border-0 tablet:bg-transparent tablet:px-0">
        {children}
      </div>
    </>
  )
}
