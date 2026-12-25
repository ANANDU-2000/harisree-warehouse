/** Urgent alerts, spoken to the owner while the app is open. The sentences come from the server, made from the shop's own numbers; no AI.
 *  It waits while somebody talks, types or the app is hidden, and forgets what is older than ten minutes. */
import { useGuide } from '@/features/guide/guide'
import { isMuted, soundsHeld } from '@/lib/feedback'

export interface Say { en: string; ml: string }
const TRY_MS = 3000, FORGET_MS = 600_000
let waiting: { say: Say; at: number }[] = []
let timer = 0
let talking = false

export function inOne(list: Say[], lang: 'en' | 'ml'): string {
  const first = list.slice(0, 2).map((s) => s[lang]).join(' ')
  const more = list.length - 2
  return more <= 0 ? first : lang === 'ml' ? `${first} ഇനിയും ${more} അറിയിപ്പ് കൂടിയുണ്ട്.` : `${first} And ${more} more.`
}

const typing = () => { const e = document.activeElement; return !!e?.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, [contenteditable=true]') }
export const busy = () => talking || document.visibilityState !== 'visible' || soundsHeld() || typing() || !!document.querySelector('[data-testid=guide-text], audio[data-playing]')

async function go() {
  timer = 0
  waiting = waiting.filter((w) => Date.now() - w.at < FORGET_MS)
  if (!waiting.length) return
  if (busy()) { timer = window.setTimeout(() => void go(), TRY_MS); return }
  const now = waiting
  waiting = []
  talking = true
  try {
    const { createVoicePlayer } = await import('@/features/assistant/voicePlayer')
    await createVoicePlayer(() => {}).speak(inOne(now.map((w) => w.say), useGuide.getState().lang)) // no voice for the language, or no touch yet: the alert is on the screen anyway
  } finally { talking = false }
}

export function speakAlerts(says: Say[]) {
  if (!says.length || isMuted()) return
  waiting.push(...says.map((say) => ({ say, at: Date.now() })))
  if (!timer) timer = window.setTimeout(() => void go(), 600) // after the sound of the alert
}
