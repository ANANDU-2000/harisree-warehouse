import { clsx } from 'clsx'
import { Illustration, type ArtKind } from './Illustrations'
import type { HTMLAttributes, ReactNode } from 'react'

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={clsx('rounded-lg border border-border bg-card p-4', className)} {...rest} />
}

export function Chip({ selected, onClick, children }: { selected?: boolean; onClick?: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={clsx(
        'min-h-12 rounded-full border-2 px-4 text-base font-semibold whitespace-nowrap',
        selected ? 'border-primary bg-primary-soft text-primary' : 'border-border bg-card text-body hover:border-border-strong',
      )}
    >
      {children}
    </button>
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

export function EmptyState({ title, message, action, art }: { title: string; message?: string; action?: ReactNode; art?: ArtKind }) {
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-center">
      {art && <Illustration kind={art} />}
      <p className="text-lg font-semibold text-text">{title}</p>
      {message && <p className="max-w-sm text-body">{message}</p>}
      {action}
    </div>
  )
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
      <p className="text-body">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="min-h-12 rounded-md border border-border px-4 font-semibold text-primary">
          Try again
        </button>
      )}
    </div>
  )
}

export function PageHeader({ title, subtitle, actions, back }: { title: string; subtitle?: string; actions?: ReactNode; back?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center gap-3 pb-4">
      {back}
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[1.375rem] font-bold text-text">{title}</h1>
        {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  )
}
