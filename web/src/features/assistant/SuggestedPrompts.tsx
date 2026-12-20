/** Shortcuts shown when the conversation is empty. Each one asks something the assistant can really answer today. */
import { Boxes, Camera, ClipboardList, Repeat2, ShoppingCart, Truck, Wallet, type LucideIcon } from '@/ui/icons'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Button, Input } from '@/ui'

type Card = { label: string; sub: string; icon: LucideIcon; run: () => void; testid?: string }

function RepeatForm({ busy, onRepeat, className }: { busy: boolean; onRepeat: (supplier: string) => void; className?: string }) {
  const [supplier, setSupplier] = useState('')
  return (
    <form className={`flex items-end gap-2 ${className ?? ''}`} onSubmit={(e) => { e.preventDefault(); onRepeat(supplier) }}>
      <div className="min-w-0 flex-1">
        <Input
          autoFocus
          label="Supplier for repeat purchase"
          value={supplier}
          onChange={(e) => setSupplier(e.target.value)}
          placeholder="Supplier name"
          data-testid="assistant-repeat-supplier"
        />
      </div>
      <Button type="submit" disabled={busy || !supplier.trim()} data-testid="assistant-repeat" className="min-h-12">Repeat</Button>
    </form>
  )
}

export function SuggestedPrompts({ onAsk, onFill, onRepeat, busy, variant = 'groups' }: { onAsk: (text: string) => void; onFill: (text: string) => void; onRepeat: (supplier: string) => void; busy: boolean; variant?: 'groups' | 'chips' | 'tiles' }) {
  const nav = useNavigate()
  const [repeating, setRepeating] = useState(false)
  const groups: { title: string; cards: Card[] }[] = [
    { title: 'Stock', cards: [
      { label: 'Check Stock', sub: 'What is low on stock?', icon: Boxes, run: () => onAsk('What is low on stock?') },
      { label: 'Pending Deliveries', sub: 'What has not arrived', icon: Truck, run: () => onAsk('Which deliveries are pending?') },
    ] },
    { title: 'Purchases', cards: [
      { label: 'Add Purchase', sub: 'Say or type what you bought', icon: ShoppingCart, run: () => onFill('Add a purchase of ') },
      { label: "Today's Purchases", sub: 'Total purchases today', icon: Wallet, run: () => onAsk('Total purchases today') },
      { label: 'Recent Purchases', sub: 'The latest deals', icon: ClipboardList, run: () => onAsk('Show recent purchases') },
      { label: 'Repeat last purchase', sub: "Copy a supplier's last order", icon: Repeat2, run: () => setRepeating((v) => !v), testid: 'assistant-repeat-toggle' },
    ] },
    { title: 'Bills', cards: [
      { label: 'Scan a Bill', sub: 'Photo to purchase draft', icon: Camera, run: () => nav('/purchase/scan-draft') },
    ] },
  ]
  const all = groups.flatMap((g) => g.cards)

  if (variant === 'tiles' || variant === 'chips') {
    // Phone and desktop start screens: one row of grey chips (phone swipes sideways, desktop wraps).
    return (
      <div className="grid gap-3" data-testid="assistant-suggestions">
        <div className={variant === 'tiles'
          ? 'flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
          : 'flex flex-wrap justify-center gap-2'}>
          {all.map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={busy}
              onClick={c.run}
              data-testid={c.testid}
              className="flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-surface2 px-4 text-[15px] font-semibold whitespace-nowrap text-text transition hover:bg-border active:scale-[0.97] disabled:opacity-60 motion-reduce:transition-none"
            >
              <c.icon className="size-[18px] text-text" aria-hidden />
              {c.label}
            </button>
          ))}
        </div>
        {repeating && <RepeatForm busy={busy} onRepeat={onRepeat} className={variant === 'chips' ? 'mx-auto w-full max-w-md' : undefined} />}
      </div>
    )
  }
  return (
    <div className="grid items-start gap-5 pt-2 md:grid-cols-3" data-testid="assistant-suggestions">
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title} className="grid gap-1">
          <h2 className="px-1 pb-1 text-[13px] font-semibold text-muted">{g.title}</h2>
          {g.cards.map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={busy}
              onClick={c.run}
              data-testid={c.testid}
              className="flex min-h-14 items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-surface2 active:bg-surface2 disabled:opacity-60 motion-reduce:transition-none"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface2 text-text"><c.icon className="size-5" aria-hidden /></span>
              <span className="min-w-0">
                <span className="block truncate text-base font-semibold text-text">{c.label}</span>
                <span className="block truncate text-sm text-muted">{c.sub}</span>
              </span>
            </button>
          ))}
          {g.title === 'Purchases' && repeating && <RepeatForm busy={busy} onRepeat={onRepeat} />}
        </section>
      ))}
    </div>
  )
}
