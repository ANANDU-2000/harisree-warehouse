import { ArrowLeft, Eye as EyeIcon, EyeOff as EyeOffIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'

/** AuthPageShell + AuthFormCard + transparent AppBar (forgot/reset password pages). */
export function AuthCardPage({ title, children }: { title: string; children: ReactNode }) {
  const navigate = useNavigate()
  const canPop = ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0
  return (
    <main className="min-h-dvh bg-bg">
      <header className="flex h-14 items-center gap-1 px-1 text-primary">
        {canPop && (
          <button type="button" aria-label="Back" onClick={() => navigate(-1)} className="grid size-12 place-items-center rounded-full hover:bg-surface2">
            <ArrowLeft size={24} />
          </button>
        )}
        <h1 className="px-3 text-lg font-bold">{title}</h1>
      </header>
      <div className="flex justify-center px-4 pt-2 pb-6">
        <div className="w-full max-w-[420px] rounded-lg border border-border bg-card p-4 shadow-sm">
          {children}
        </div>
      </div>
    </main>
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
