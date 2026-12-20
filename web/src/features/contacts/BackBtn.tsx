import { ArrowLeft } from 'lucide-react'
import { useNavigate } from 'react-router'

/** The one back control for every sub-page header: 44px icon button, accessible name "Back". */
export function BackBtn({ to }: { to?: string }) {
  const nav = useNavigate()
  return (
    <button type="button" aria-label="Back" onClick={() => (to ? nav(to) : nav(-1))} className="-ml-2 grid size-11 shrink-0 place-items-center rounded-full text-text hover:bg-surface2 active:bg-surface2">
      <ArrowLeft className="size-5" />
    </button>
  )
}
