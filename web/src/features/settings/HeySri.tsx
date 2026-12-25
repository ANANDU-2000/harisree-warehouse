/** "Hey Sri", on this phone only: off until somebody turns it on. */
import { useSession } from '@/auth/session'
import { setWake, setWakeScreen, useWake, WAKE_READY, wakePossible } from '@/features/advisor/wakeWord'
import { Group, SwitchRow } from './parts'

const WORD = { off: '', loading: 'Getting ready…', listening: 'Listening now. Say "Hey Sri"', waiting: 'It waits until the microphone is free', resting: 'It rests for 10 minutes, because of noise', failed: '' }

export function HeySri() {
  const { on, screen, state, note } = useWake()
  const signedIn = useSession((s) => !!s.business)
  if (!WAKE_READY || !signedIn || !wakePossible()) return null
  return (
    <Group title="Talk without touching">
      <SwitchRow title='Say "Hey Sri" to talk' sub="Works while the app is open on the screen" data-testid="wake-switch" checked={on} onChange={(e) => setWake(e.target.checked)} />
      {on && <p role="status" data-testid="wake-state" className="px-4 py-3 text-[15px] text-muted">{note || WORD[state] || 'Touch the screen once, then it listens'}</p>}
      {on && 'wakeLock' in navigator && <SwitchRow title="Keep the screen on" sub="For a phone on the counter. Uses more battery" data-testid="wake-screen" checked={screen} onChange={(e) => setWakeScreen(e.target.checked)} />}
      <p className="px-4 py-3 text-[15px] text-muted">The words are heard on this phone. No sound leaves it before "Hey Sri".</p>
    </Group>
  )
}
