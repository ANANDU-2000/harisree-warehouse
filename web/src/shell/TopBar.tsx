import { Plus, Settings } from 'lucide-react'
import { NavLink } from 'react-router'
import { SyncChip } from '@/ui'
import { BellLink, ICON_BTN } from './parts'

/** Desktop/tablet header: 56px, workspace identity on the left, status + bell + settings + primary action on the right. */
export function TopBar({ title, role, unread, onNew }: { title: string; role: string; unread: number; onNew?: () => void }) {
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-white/60 bg-white/75 px-6 backdrop-blur-xl" data-testid="topbar">
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-[14px] font-semibold text-text">{title}</p>
        <p className="text-[11px] text-muted">{role}</p>
      </div>
      <SyncChip />
      {onNew && (
        <button type="button" onClick={onNew} aria-label="New purchase"
          className="mr-1 inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-primary px-3 text-[14px] font-semibold text-white shadow-[0_4px_12px_-4px_rgba(8,127,99,.5)] active:scale-[0.98]">
          <Plus className="size-4" strokeWidth={2} /> New purchase
        </button>
      )}
      <BellLink count={unread} />
      <NavLink to="/settings" aria-label="Settings" className={ICON_BTN}><Settings className="size-[18px]" strokeWidth={1.75} /></NavLink>
    </header>
  )
}
