/** The assistant itself: one glowing blue circle, used on the assistant page, in a live talk and floating on every page.
 * It moves by state (idle glow, listening swell, thinking turn, speaking glow). `level` (0 to 1) is the sound level; it changes the glow, never the size. */
import { clsx } from 'clsx'

export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking'

export function Orb({ state = 'idle', level = 0, size = 48, className }: { state?: OrbState; level?: number; size?: number; className?: string }) {
  const lv = Math.max(0, Math.min(1, level))
  return (
    <span className={clsx('orb', `orb-${state}`, className)} data-testid="orb" data-state={state} aria-hidden style={{ width: size, height: size, ['--lv' as string]: lv.toFixed(2) }}>
      <span className="orb-halo" />
      <span className="orb-body"><span className="orb-flow orb-flow-a" /><span className="orb-flow orb-flow-b" /><span className="orb-shine" /></span>
    </span>
  )
}

/** One 0..1 value from the recorder's list of bar heights. */
export const loudness = (bars: number[]) => (bars.length ? Math.min(1, (bars.reduce((a, b) => a + b, 0) / bars.length) * 2.2) : 0)
