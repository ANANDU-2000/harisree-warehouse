/** One language choice for the guide and the assistant, kept on this device. */
import { clsx } from 'clsx'
import { useGuide } from './guide'

export function LangSwitch({ className }: { className?: string }) {
  const { lang, setLang } = useGuide()
  return (
    <div role="group" aria-label="Language" data-testid="lang-switch" className={clsx('flex shrink-0 rounded-full bg-surface2 p-1', className)}>
      {([['ml', 'മലയാളം'], ['en', 'English']] as const).map(([l, name]) => <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => setLang(l)} className={clsx('min-h-10 rounded-full px-3.5 text-[15px] font-semibold', lang === l ? 'bg-white text-primary shadow-sm' : 'text-body')}>{name}</button>)}
    </div>
  )
}
