/** Items the voice is still filling: what is known, and what is missing. They join the list above when they are complete. */
import { clsx } from 'clsx'
import { useBusinessId } from '@/auth/session'
import { editForm, useTalk } from '@/features/advisor/liveTalk'
import { useWord } from '@/features/advisor/talkWords'
import { formatMoney, formatQty } from '@/ui'
import { Mic, Trash2 } from '@/ui/icons'
import { fromPage, unfinished } from './fromCard'
import { draftNow } from './store'

const MANY: Record<string, string> = { bag: 'bags', box: 'boxes', tin: 'tins', piece: 'pieces' }

export function TalkLines() {
  const bid = useBusinessId()
  const w = useWord()
  const card = useTalk((s) => s.card)
  const open = unfinished(card)
  if (!card || !open.length) return null
  const remove = (i: number) => { const rest = { ...card, lines: card.lines.filter((_, j) => j !== i) }; void editForm(bid, fromPage(draftNow(), rest)).catch(() => undefined) }
  return (
    <ul className="flex flex-col gap-2" data-testid="talk-lines">
      {open.map(({ l, i }) => {
        const part = (key: string, value: string, ask: string) => <span key={key + value} className={clsx('rounded-lg px-2 py-1 text-[15px] font-semibold', value ? 'field-new bg-surface2 text-text' : 'field-asked text-primary')}>{value || ask}</span>
        return (
          <li key={i} className="flex items-center gap-2 rounded-xl border-2 border-dashed border-primary bg-primary-soft p-3">
            <Mic className="size-5 shrink-0 text-primary" aria-hidden />
            <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {part('item', l.item.name, w('Which item?'))}
              {part('qty', l.qty != null ? `${formatQty(l.qty)} ${w(l.qty === 1 ? l.unit ?? '' : MANY[l.unit ?? ''] ?? l.unit ?? '')}` : '', w('How many?'))}
              {part('rate', l.rate != null ? formatMoney(l.rate).replace(/\.00$/, '') : '', w('What rate?'))}
            </div>
            <button type="button" aria-label={`Remove ${l.item.name || 'this line'}`} onClick={() => remove(i)} className="grid size-11 shrink-0 place-items-center rounded-full text-error hover:bg-error-bg"><Trash2 className="size-4" /></button>
          </li>
        )
      })}
    </ul>
  )
}
