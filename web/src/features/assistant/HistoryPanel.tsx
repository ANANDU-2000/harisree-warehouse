/** Past conversations: a drawer that slides in from the left. Open one to continue it, delete one, or start a new chat. */
import { MessageSquare, Plus, Trash2, X } from '@/ui/icons'
import { useEffect } from 'react'
import type { ChatSummary } from './chatStore'

const DAY = 24 * 60 * 60 * 1000
function bucket(at: number): string {
  const start = new Date(); start.setHours(0, 0, 0, 0)
  const d = start.getTime() - at
  if (at >= start.getTime()) return 'Today'
  if (d <= DAY) return 'Yesterday'
  if (d <= 7 * DAY) return 'Previous 7 days'
  return 'Older'
}
const clock = (at: number) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export function HistoryPanel(p: { open: boolean; items: ChatSummary[]; currentId: string; onClose: () => void; onOpen: (id: string) => void; onDelete: (id: string) => void; onNew: () => void }) {
  const { open, onClose } = p
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  const groups = ['Today', 'Yesterday', 'Previous 7 days', 'Older']
    .map((g) => ({ g, rows: p.items.filter((c) => bucket(c.at) === g) }))
    .filter((x) => x.rows.length > 0)
  return (
    <div className="fixed inset-0 z-50 flex" data-testid="history-panel" role="dialog" aria-modal="true" aria-label="Chat history">
      <div className="flex h-full w-[min(20rem,88vw)] flex-col bg-card shadow-lg">
        <div className="flex items-center gap-2 border-b border-border p-3">
          <h2 className="flex-1 text-lg font-bold text-text">History</h2>
          <button type="button" onClick={p.onClose} aria-label="Close history" data-testid="history-close" className="grid size-11 place-items-center rounded-full text-muted hover:bg-surface2" autoFocus><X className="size-5" /></button>
        </div>
        <div className="p-3">
          <button type="button" onClick={p.onNew} data-testid="history-new" className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-base font-semibold text-white active:bg-primary-pressed">
            <Plus className="size-5" aria-hidden /> New chat
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          {groups.length === 0 && <p className="px-1 pt-4 text-sm text-muted" data-testid="history-empty">No earlier chats yet. They are kept on this device for 30 days.</p>}
          {groups.map(({ g, rows }) => (
            <section key={g} aria-label={g} className="pb-3">
              <h3 className="px-1 pb-1 pt-2 text-[13px] font-semibold text-muted">{g}</h3>
              <ul className="grid gap-1">
                {rows.map((c) => (
                  <li key={c.id} className={`flex items-center rounded-xl ${c.id === p.currentId ? 'bg-surface2' : 'hover:bg-surface2'}`}>
                    <button type="button" onClick={() => p.onOpen(c.id)} data-testid="history-item" aria-current={c.id === p.currentId} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3 text-left">
                      <MessageSquare className="size-4 shrink-0 text-muted" aria-hidden />
                      <span className="min-w-0">
                        <span className="block truncate text-[15px] font-semibold text-text">{c.title}</span>
                        <span className="block truncate text-xs text-muted">{clock(c.at)}</span>
                      </span>
                    </button>
                    <button type="button" onClick={() => p.onDelete(c.id)} aria-label={`Delete chat: ${c.title}`} data-testid="history-delete" className="grid size-12 shrink-0 place-items-center rounded-full text-muted hover:text-error"><Trash2 className="size-4" /></button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
      <button type="button" aria-label="Close history" tabIndex={-1} onClick={p.onClose} className="h-full flex-1 bg-text/40" />
    </div>
  )
}
