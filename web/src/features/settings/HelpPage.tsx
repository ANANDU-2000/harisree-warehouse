/** /settings/help: the one user guide, start to end. The same words as the voice guide, to read, search, or see on the real page. */
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useSession } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { chaptersFor, FLOW, type Part } from '@/features/guide/chapters'
import { useGuide } from '@/features/guide/guide'
import { LangSwitch } from '@/features/guide/LangSwitch'
import { tour } from '@/features/guide/steps'
import { Button, EmptyState, PageHeader, SearchField } from '@/ui'
import { ChevronDown, Volume2 } from '@/ui/icons'
import { About } from './About'

const SAY = {
  en: { tour: 'Show me with voice', see: 'Show me on the page', flow: 'The whole job, start to end', about: 'About this software', none: 'Nothing found', other: 'Try another word, or ask the assistant.', find: 'Search the guide' },
  ml: { tour: 'വോയ്സിൽ കാണിക്കുക', see: 'പേജിൽ കാണിക്കുക', flow: 'ജോലി മുഴുവൻ, തുടക്കം മുതൽ', about: 'ഈ സോഫ്റ്റ്‌വെയറിനെക്കുറിച്ച്', none: 'ഒന്നും കിട്ടിയില്ല', other: 'വേറെ വാക്ക് നോക്കൂ, അല്ലെങ്കിൽ അസിസ്റ്റന്റിനോട് ചോദിക്കൂ.', find: 'ഗൈഡിൽ തിരയുക' },
}
const row = 'flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-base leading-6 font-semibold text-text hover:bg-surface2 [&::-webkit-details-marker]:hidden'
const Arrow = () => <ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />

export default function HelpPage() {
  const role = useSession((s) => (s.business?.role ?? 'staff').toLowerCase())
  const known = role === 'owner' || role === 'admin' || role === 'manager' ? role : 'staff'
  const boss = known === 'owner' || known === 'admin' // it tells what the AI costs
  const { lang, open } = useGuide()
  const nav = useNavigate()
  const { hash } = useLocation()
  const t = SAY[lang]
  const [q, setQ] = useState('')
  const find = q.trim().toLowerCase()
  const hit = (s: string) => s.toLowerCase().includes(find)
  const chapters = chaptersFor(known).map((c) => ({
    ...c, parts: !find ? c.parts : c.parts.map((p): Part => ({ ...p, topic: hit(p.topic.title.en) || hit(p.topic.title.ml) ? p.topic : { ...p.topic, steps: p.topic.steps.filter((s) => hit(s.en) || hit(s.ml)) } })).filter((p) => p.topic.steps.length > 0),
  })).filter((c) => c.parts.length > 0)
  const goTo = (id: string) => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  useEffect(() => { // a link to one part: /settings/help#fix
    const el = hash ? document.getElementById(hash.slice(1)) : null
    if (el instanceof HTMLDetailsElement) el.open = true
    el?.scrollIntoView({ block: 'start' })
  }, [hash])
  return (
    <div data-testid="help-page" lang={lang} className="mx-auto max-w-3xl pb-10">
      <PageHeader title="User guide" back={<BackBtn to="/settings" />} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <LangSwitch />
        <Button onClick={() => { const first = tour(known === 'staff')[0]!; open(first.key, true); void nav((known === 'staff' ? first.go?.staff : first.go?.owner)!) }} data-testid="help-tour" icon={<Volume2 className="size-5" aria-hidden />}>{t.tour}</Button>
      </div>
      <SearchField label="Search the guide" value={q} onChange={setQ} placeholder={t.find} className="mb-4" />

      {!find && (
        <>
          <section className="mb-4 rounded-2xl border border-border bg-card p-4" data-testid="help-flow">
            <h2 className="mb-3 text-lg leading-6 font-bold text-text">{t.flow}</h2>
            <ol className="grid gap-3">{FLOW.map((f, i) => {
              const [head, ...rest] = f[lang].split(': ')
              return <li key={f.en} className="flex gap-3 text-base leading-6 text-body"><span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-[15px] font-bold text-white">{i + 1}</span><span className="min-w-0"><b className="text-text">{head}</b><br />{(rest.join(': ')).replace(/^./, (c) => c.toUpperCase())}</span></li>
            })}</ol>
          </section>
          <nav aria-label="Parts of the guide" className="mb-5 flex flex-wrap gap-2">
            {[...chapters.map((c) => [c.key, c.title[lang]] as const), ...(boss ? [['about', t.about] as const] : [])].map(([k, name]) => <button key={k} type="button" onClick={() => goTo(k)} className="min-h-11 rounded-full border border-border bg-card px-4 text-[15px] font-semibold text-text active:bg-surface2">{name}</button>)}
          </nav>
        </>
      )}

      {chapters.length === 0 && <EmptyState title={t.none} message={t.other} />}
      {chapters.map((c) => (
        <section key={c.key} id={c.key} className="mb-5 scroll-mt-20" data-testid="help-chapter">
          <h2 className="mb-2 px-1 text-lg leading-6 font-bold text-text">{c.title[lang]}</h2>
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            {c.parts.map(({ topic, to }) => (
              <details key={`${topic.key}${find ? '-found' : ''}`} id={topic.key} open={!!find || undefined} className="group scroll-mt-20" data-testid="help-topic">
                <summary className={row}>{topic.title[lang]}<Arrow /></summary>
                <ol className="grid list-decimal gap-3 pr-4 pb-4 pl-10 text-base leading-7 text-body marker:font-bold marker:text-primary">{topic.steps.map((s) => <li key={s.en} className="pl-1 break-words">{s[lang]}</li>)}</ol>
                {to && <Button variant="secondary" className="mb-4 ml-4" onClick={() => { open(topic.key); void nav(to) }}>{t.see}</Button>}
              </details>
            ))}
          </div>
        </section>
      ))}
      {!find && boss && (
        <details id="about" className="group scroll-mt-20 rounded-2xl border border-border bg-card" data-testid="help-about">
          <summary className={row}>{t.about}<Arrow /></summary>
          <div className="border-t border-border p-4"><About /></div>
        </details>
      )}
    </div>
  )
}
