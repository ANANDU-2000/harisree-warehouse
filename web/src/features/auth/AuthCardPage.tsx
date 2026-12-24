import { ArrowLeft, Eye as EyeIcon, EyeOff as EyeOffIcon } from '@/ui/icons'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'

/** Real brand: logo + warehouse photo under a deep-green gradient. */
export function AuthBrandHero({ compact = false }: { compact?: boolean }) {
  return (
    <section
      aria-label="New Harisree Agency"
      className={`relative flex flex-col justify-end overflow-hidden bg-primary text-white ${compact ? 'h-[180px]' : 'h-[260px]'} desktop:h-auto desktop:min-h-dvh desktop:justify-between desktop:p-10`}
    >
      <img src="/brand/warehouse.webp" alt="" aria-hidden className="absolute inset-0 size-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-t from-primary-pressed via-primary/80 to-primary/45" />
      <div className="relative flex items-center gap-3 px-5 pb-10 desktop:p-0">
        <img src="/brand/logo.webp" alt="New Harisree logo" className="size-14 rounded-full bg-white/10 object-cover ring-2 ring-accent desktop:size-16" />
        <div>
          <p className="text-xl leading-tight font-bold">New Harisree</p>
          <p className="text-sm font-medium text-white/85">Agency, Thrithalloor, Thrissur</p>
        </div>
      </div>
      <div className="relative hidden desktop:block">
        <p className="text-[32px] leading-tight font-bold">
          Know what you ordered.
          <br />
          Know what arrived.
        </p>
        <p className="mt-2 max-w-[420px] text-base text-white/85">Purchases, stock and deliveries for New Harisree Agency.</p>
      </div>
    </section>
  )
}

/** Split layout: phone = hero over a white rounded sheet; desktop = photo left, form right. */
export function AuthShell({ children, compact, back }: { children: ReactNode; compact?: boolean; back?: ReactNode }) {
  return (
    <main className="auth-brand min-h-dvh bg-primary desktop:grid desktop:grid-cols-2 desktop:bg-bg">
      <div className="relative">
        <AuthBrandHero compact={compact} />
        {back}
      </div>
      <div className="relative -mt-6 min-h-[calc(100dvh-156px)] rounded-t-3xl bg-bg px-5 pt-6 pb-8 desktop:mt-0 desktop:flex desktop:min-h-dvh desktop:items-center desktop:justify-center desktop:rounded-none desktop:p-10">
        <div className="mx-auto w-full max-w-[420px]">{children}</div>
      </div>
    </main>
  )
}

/** Forgot/reset password pages: shell + title + back button. */
export function AuthCardPage({ title, children }: { title: string; children: ReactNode }) {
  const navigate = useNavigate()
  const canPop = ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0
  const back = canPop ? (
    <button
      type="button"
      aria-label="Back"
      onClick={() => navigate(-1)}
      className="absolute top-2 left-2 grid size-12 place-items-center rounded-full bg-black/25 text-white hover:bg-black/35 desktop:hidden"
    >
      <ArrowLeft size={24} />
    </button>
  ) : null
  return (
    <AuthShell compact back={back}>
      <h1 className="mb-3 text-sm font-bold tracking-wide text-primary uppercase">{title}</h1>
      {children}
    </AuthShell>
  )
}

export function PasswordToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  const label = shown ? 'Hide password' : 'Show password'
  return (
    <button type="button" onClick={onToggle} aria-label={label} title={label} className="grid size-12 place-items-center rounded-full text-muted hover:bg-surface2">
      {shown ? <EyeOffIcon /> : <EyeIcon />}
    </button>
  )
}
