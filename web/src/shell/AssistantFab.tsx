import { NavLink } from 'react-router'
import { GSparkle } from '@/ui/Glyph'

/** Phone only: a small round assistant button floating bottom-right above the tab bar, like Meta AI in WhatsApp.
 * It is not a tab: the bottom bar keeps Home, Stock, +, Purchases, More. */
export function AssistantFab() {
  return (
    <NavLink
      to="/assistant"
      aria-label="Assistant"
      data-testid="assistant-fab"
      className="fixed right-4 bottom-[calc(var(--nav-h,3.5rem)+0.875rem)] z-30 grid size-[52px] place-items-center rounded-full bg-[conic-gradient(from_200deg,var(--color-primary),var(--color-fresh),var(--color-accent),var(--color-primary))] p-[2.5px] shadow-lg transition active:scale-95 motion-reduce:transition-none"
    >
      <span className="grid size-full place-items-center rounded-full bg-card text-primary">
        <GSparkle className="size-6" />
      </span>
    </NavLink>
  )
}
