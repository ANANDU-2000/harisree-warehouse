import { ArrowLeft } from '@/ui/icons'
import { useNavigate } from 'react-router'
import { useGoBack } from '@/shell/titleHooks'

/** The one back control for every sub-page header: 44px icon button, accessible name "Back".
 *  `to` opens that page; `history` goes back a page when there is one and opens `to` only when there is not. */
export function BackBtn({ to, history = false }: { to?: string; history?: boolean }) {
  const nav = useNavigate()
  const goBack = useGoBack(to)
  return (
    <button type="button" aria-label="Back" onClick={() => (to && !history ? void nav(to) : goBack())} className="-ml-2 grid size-11 shrink-0 place-items-center rounded-full text-text hover:bg-surface2 active:bg-surface2">
      <ArrowLeft className="size-5" />
    </button>
  )
}
