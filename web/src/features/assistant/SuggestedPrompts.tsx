/** Three things worth asking right now, by role and time of day. */
import { useSession } from '@/auth/session'
import { useGuide } from '@/features/guide/guide'
import type { Lang } from '@/features/guide/steps'

export function suggestionsFor(role: string, hour: number, lang: Lang = 'en'): string[] {
  if (lang === 'ml') { // each of these is answered by the server without any AI
    if (role === 'staff') return ['എന്താണ് കുറവ്?', 'എണ്ണാനുള്ളത് എന്താണ്?', 'ഞാൻ ഇന്ന് എന്ത് ചെയ്തു?']
    if (hour < 12) return ['ഇന്ന് എന്ത് ഓർഡർ ചെയ്യണം?', 'വരാനുള്ള സാധനം ഏതൊക്കെ?', 'ഈ മാസം എത്ര വാങ്ങി?']
    if (hour < 17) return ['ഇന്നത്തെ പർച്ചേസ്', 'എന്താണ് കുറവ്?', 'വില മാറിയത് കാണിക്കൂ']
    return ['ഇന്ന് കട എങ്ങനെയുണ്ട്?', 'ഇന്ന് വിറ്റത് എത്ര?', 'സ്റ്റാഫ് ഇന്ന് എന്ത് ചെയ്തു?']
  }
  if (role === 'staff') return ['What is low on stock?', 'What is not checked yet?', 'What did I do today?']
  if (hour < 12) return ['What should we order today?', 'Which deliveries are pending?', 'Purchases this month']
  if (hour < 17) return ["Today's purchases", 'What is low on stock?', 'Show price changes']
  return ['How is the shop today?', 'Sold or missing today', 'What did the staff do today?']
}

export function SuggestedPrompts({ onAsk, busy }: { onAsk: (text: string) => void; busy: boolean }) {
  const role = useSession((s) => s.business?.role) ?? 'staff'
  const lang = useGuide((s) => s.lang)
  return (
    <div className="flex flex-wrap justify-center gap-2" data-testid="assistant-suggestions">
      {suggestionsFor(role, new Date().getHours(), lang).map((q) => (
        <button key={q} type="button" disabled={busy} onClick={() => onAsk(q)} className="min-h-11 rounded-full border border-border bg-card px-4 text-[15px] font-medium text-text transition hover:bg-surface2 disabled:opacity-60">{q}</button>
      ))}
    </div>
  )
}
