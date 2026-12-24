/** Three things worth asking right now, by role and time of day. */
import { useSession } from '@/auth/session'

export function suggestionsFor(role: string, hour: number): string[] {
  if (role === 'staff') return ['What is low on stock?', 'What is not checked yet?', 'What did I do today?']
  if (hour < 12) return ['What should we order today?', 'Which deliveries are pending?', 'Purchases this month']
  if (hour < 17) return ["Today's purchases", 'What is low on stock?', 'Show price changes']
  return ['How is the shop today?', 'Sold or missing today', 'What did the staff do today?']
}

export function SuggestedPrompts({ onAsk, busy }: { onAsk: (text: string) => void; busy: boolean }) {
  const role = useSession((s) => s.business?.role) ?? 'staff'
  return (
    <div className="flex flex-wrap justify-center gap-2" data-testid="assistant-suggestions">
      {suggestionsFor(role, new Date().getHours()).map((q) => (
        <button key={q} type="button" disabled={busy} onClick={() => onAsk(q)} className="min-h-11 rounded-full border border-border bg-card px-4 text-[15px] font-medium text-text transition hover:bg-surface2 disabled:opacity-60">{q}</button>
      ))}
    </div>
  )
}
