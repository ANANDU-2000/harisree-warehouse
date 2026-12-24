/** /settings/help: the user guide. The same words as the voice guide, to read and search. */
import { useState } from 'react'
import { useIsStaff } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { useGuide } from '@/features/guide/guide'
import { TOPICS, tour, type Topic } from '@/features/guide/steps'
import { Button, EmptyState, PageHeader, SearchField } from '@/ui'
import { ChevronDown, Volume2 } from '@/ui/icons'

const MORE: Topic[] = [
  { key: 'fix', title: { en: 'Something not working?', ml: 'എന്തെങ്കിലും പ്രശ്നമുണ്ടോ?' }, steps: [
    { en: 'Numbers look old: open Settings, Troubleshooting, and press Refresh all stats.', ml: 'കണക്ക് പഴയതാണെന്ന് തോന്നിയാൽ സെറ്റിങ്സിൽ ട്രബിൾഷൂട്ടിങ് എടുത്ത് റിഫ്രഷ് അമർത്തുക.' },
    { en: 'No internet: a stock count is kept on the phone and sent when the internet is back.', ml: 'ഇന്റർനെറ്റ് ഇല്ലെങ്കിൽ എണ്ണിയത് ഫോണിൽ സൂക്ഷിക്കും. ഇന്റർനെറ്റ് വരുമ്പോൾ തനിയെ അയക്കും.' },
    { en: 'Microphone or camera is off: allow it for this app in the phone settings, and open the app with its https address.', ml: 'മൈക്കോ ക്യാമറയോ കിട്ടുന്നില്ലെങ്കിൽ ഫോൺ സെറ്റിങ്സിൽ ഈ ആപ്പിന് അനുമതി കൊടുക്കുക.' },
    { en: 'A button is missing: some actions need permission. Ask the owner.', ml: 'ഒരു ബട്ടൺ കാണുന്നില്ലെങ്കിൽ അതിന് അനുമതി വേണം. ഓണറോട് ചോദിക്കുക.' },
  ] },
]
const OWNER_ONLY = new Set(['home', 'purchases', 'reports', 'ai-report', 'contacts', 'settings', 'ai-usage'])
const STAFF_ONLY = new Set(['staff-home', 'deliveries'])

export default function HelpPage() {
  const staff = useIsStaff()
  const { lang, setLang, open } = useGuide()
  const [q, setQ] = useState('')
  const word = q.trim().toLowerCase()
  const hit = (s: string) => s.toLowerCase().includes(word)
  const list = [...TOPICS.filter((t) => !(staff ? OWNER_ONLY : STAFF_ONLY).has(t.key)), ...MORE]
    .map((t) => ({ ...t, steps: !word || hit(t.title.en) || hit(t.title.ml) ? t.steps : t.steps.filter((s) => hit(s.en) || hit(s.ml)) })).filter((t) => t.steps.length > 0)
  return (
    <div data-testid="help-page" className="mx-auto max-w-3xl pb-8">
      <PageHeader title="User guide" back={<BackBtn to="/settings" />} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button onClick={() => open(tour(staff)[0]!.key, true)} data-testid="help-tour" icon={<Volume2 className="size-5" aria-hidden />}>Show me with voice</Button>
        <div role="group" aria-label="Language" className="flex gap-1 rounded-xl bg-surface2 p-1">
          {([['ml', 'മലയാളം'], ['en', 'English']] as const).map(([l, name]) => <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => setLang(l)} className={`min-h-10 rounded-lg px-3 font-semibold ${lang === l ? 'bg-white text-primary shadow-sm' : 'text-body'}`}>{name}</button>)}
        </div>
      </div>
      <SearchField label="Search the guide" value={q} onChange={setQ} placeholder="Search the guide" className="mb-3" />
      {list.length === 0 ? <EmptyState title="Nothing found" message="Try another word, or ask the assistant." /> : (
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card" lang={lang}>
          {list.map((t) => (
            <details key={`${t.key}${word ? '-found' : ''}`} open={!!word} className="group" data-testid="help-topic">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 text-base font-semibold text-text hover:bg-surface2 [&::-webkit-details-marker]:hidden">
                {t.title[lang]}<ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <ol className="grid list-decimal gap-2.5 px-4 pb-4 pl-10 text-base leading-7 text-body">{t.steps.map((s) => <li key={s.en}>{s[lang]}</li>)}</ol>
            </details>
          ))}
        </div>
      )}
    </div>
  )
}
