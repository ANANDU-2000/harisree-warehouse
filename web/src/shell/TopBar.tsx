import { ArrowLeft, Plus } from '@/ui/icons'
import { GSearch } from '@/ui/Glyph'
import { NavLink } from 'react-router'
import { GuideButton } from '@/features/guide/GuideButton'
import { SyncChip } from '@/ui'
import { BellLink, ICON_BTN } from './parts'

interface Props {
  title: string
  unread: number
  /** Present on sub-pages: shows the back arrow before the title. */
  onBack?: () => void
  onNew?: () => void
  /** Phone gets a search shortcut that no longer fits in the bottom bar (the assistant is a floating button, see AssistantFab). */
  phone?: boolean
  owner?: boolean
  /** Hide the search shortcut on screens that already have their own search box. */
  hideSearch?: boolean
}

/** The one title bar. Phone 48px, desktop 56px; title + 20px icons only (no avatar, no role line). */
export function TopBar({ title, unread, onBack, onNew, phone, owner, hideSearch }: Props) {
  return (
    <header className={`sticky top-0 z-20 flex items-center gap-1 border-b border-border bg-white/85 backdrop-blur-xl ${phone ? 'h-12 pr-1 pl-2' : 'h-14 px-4'}`} data-testid="topbar">
      {onBack && (
        <button type="button" onClick={onBack} aria-label="Back" className={ICON_BTN}>
          <ArrowLeft className="size-5" />
        </button>
      )}
      <p data-testid="topbar-title" className={`min-w-0 flex-1 truncate font-bold text-text ${phone ? (onBack ? 'text-[17px]' : 'pl-2 text-[18px]') : 'text-[16px]'}`}>{title}</p>
      {!phone && <SyncChip />}
      {onNew && (
        <button type="button" onClick={onNew} aria-label="New purchase"
          className="mr-1 inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-primary px-3 text-[14px] font-semibold text-white active:scale-[0.98]">
          <Plus className="size-4" strokeWidth={2} /> New purchase
        </button>
      )}
      {phone && owner && !hideSearch && <NavLink to="/search" aria-label="Search" className={ICON_BTN}><GSearch className="size-5" /></NavLink>}
      <GuideButton className={ICON_BTN} />
      <BellLink count={unread} />
    </header>
  )
}
