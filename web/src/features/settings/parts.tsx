/** The few pieces every Settings page is made of, so they all look and space the same. */
import { clsx } from 'clsx'
import type { ComponentProps, ReactNode } from 'react'
import { Link } from 'react-router'
import { CountBadge } from '@/features/connect/waiting'
import { ChevronDown, ChevronRight } from '@/ui/icons'

const ROW = 'flex min-h-16 w-full items-center gap-4 px-4 py-3 text-left'
export const Words = ({ title, sub }: { title: ReactNode; sub?: ReactNode }) => (
  <span className="min-w-0 flex-1"><span className="block text-base leading-6 font-semibold text-text">{title}</span>{sub && <span className="block text-[15px] leading-5 text-muted">{sub}</span>}</span>
)
export const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mb-5"><h2 className="mb-2 px-1 text-lg leading-6 font-bold text-text">{title}</h2><div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">{children}</div></section>
)
export const NavRow = ({ to, title, sub, count = 0 }: { to: string; title: string; sub?: string; count?: number }) => (
  <Link to={to} className={clsx(ROW, 'active:bg-surface2')}><Words title={title} sub={sub} />{count > 0 && <CountBadge n={count} />}<ChevronRight className="size-5 shrink-0 text-muted" aria-hidden /></Link>
)
/** An on/off line: the words left, the switch right. The whole line can be tapped. */
export const SwitchRow = ({ title, sub, ...input }: { title: string; sub?: string } & Omit<ComponentProps<'input'>, 'title'>) => (
  <label className={clsx(ROW, 'cursor-pointer')}><Words title={title} sub={sub} /><input type="checkbox" className="switch" {...input} /></label>
)
/** A part that opens with a tap. */
export const Fold = ({ title, children, testid }: { title: string; children: ReactNode; testid?: string }) => (
  <details className="group" data-testid={testid}>
    <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 text-base font-semibold text-text [&::-webkit-details-marker]:hidden">{title}<ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden /></summary>
    <div className="pb-4">{children}</div>
  </details>
)
