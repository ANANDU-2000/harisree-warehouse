/** Cards shown when the conversation is empty. Each one asks something the assistant can really answer today. */
import { Boxes, Camera, ClipboardList, Repeat2, ShoppingCart, Truck, Wallet, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '@/ui'

type Card = { label: string; sub: string; icon: LucideIcon; run: () => void; testid?: string }

export function SuggestedPrompts({ onAsk, onFill, onRepeat, busy, variant = 'groups' }: { onAsk: (text: string) => void; onFill: (text: string) => void; onRepeat: (supplier: string) => void; busy: boolean; variant?: 'groups' | 'chips' | 'tiles' }) {
  const nav = useNavigate()
  const [repeating, setRepeating] = useState(false)
  const [supplier, setSupplier] = useState('')
  const groups: { title: string; cards: Card[] }[] = [
    { title: 'Stock', cards: [
      { label: 'Check Stock', sub: 'What is low on stock?', icon: Boxes, run: () => onAsk('What is low on stock?') },
      { label: 'Pending Deliveries', sub: 'What has not arrived', icon: Truck, run: () => onAsk('Which deliveries are pending?') },
    ] },
    { title: 'Purchases', cards: [
      { label: 'Add Purchase', sub: 'Say or type what you bought', icon: ShoppingCart, run: () => onFill('Add a purchase of ') },
      { label: "Today's Purchases", sub: 'Total purchases today', icon: Wallet, run: () => onAsk('Total purchases today') },
      { label: 'Recent Purchases', sub: 'The latest deals', icon: ClipboardList, run: () => onAsk('Show recent purchases') },
      { label: 'Repeat last purchase', sub: 'Copy a supplier\'s last order', icon: Repeat2, run: () => setRepeating((v) => !v), testid: 'assistant-repeat-toggle' },
    ] },
    { title: 'Bills', cards: [
      { label: 'Scan a Bill', sub: 'Photo to purchase draft', icon: Camera, run: () => nav('/purchase/scan-draft') },
    ] },
  ]
  if (variant === 'tiles') {
    // Phone (Meta AI style): one swipeable row of tall soft cards, icon on top, label underneath.
    return (
      <div className="grid gap-2" data-testid="assistant-suggestions">
        <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {groups.flatMap((g) => g.cards).map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={busy}
              onClick={c.run}
              data-testid={c.testid}
              className="flex min-h-40 w-40 shrink-0 snap-start flex-col items-center justify-center gap-3 rounded-3xl border border-primary/15 bg-primary-soft px-3 py-4 text-center transition active:scale-[0.97] disabled:opacity-60 motion-reduce:transition-none"
            >
              <c.icon className="size-9 text-primary" aria-hidden />
              <span className="text-base font-medium leading-snug text-text">{c.label}</span>
            </button>
          ))}
        </div>
        {repeating && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); onRepeat(supplier) }}>
            <input
              autoFocus
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder="Supplier name"
              aria-label="Supplier for repeat purchase"
              data-testid="assistant-repeat-supplier"
              className="min-h-12 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 text-base text-text"
            />
            <Button type="submit" disabled={busy || !supplier.trim()} data-testid="assistant-repeat" className="min-h-12">Repeat</Button>
          </form>
        )}
      </div>
    )
  }
  if (variant === 'chips') {
    // Desktop start screen: one tidy row of chips under the composer.
    return (
      <div className="flex flex-col items-center gap-3" data-testid="assistant-suggestions">
        <div className="flex flex-wrap justify-center gap-2">
          {groups.flatMap((g) => g.cards).map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={busy}
              onClick={c.run}
              data-testid={c.testid}
              className="flex min-h-11 items-center gap-2 rounded-full border border-border bg-surface px-4 text-[15px] font-semibold text-text transition hover:border-primary hover:bg-surface2 disabled:opacity-60 motion-reduce:transition-none"
            >
              <c.icon className="size-4 text-primary" aria-hidden />
              {c.label}
            </button>
          ))}
        </div>
        {repeating && (
          <form className="flex w-full max-w-md gap-2" onSubmit={(e) => { e.preventDefault(); onRepeat(supplier) }}>
            <input
              autoFocus
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder="Supplier name"
              aria-label="Supplier for repeat purchase"
              data-testid="assistant-repeat-supplier"
              className="min-h-12 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 text-base text-text"
            />
            <Button type="submit" disabled={busy || !supplier.trim()} data-testid="assistant-repeat" className="min-h-12">Repeat</Button>
          </form>
        )}
      </div>
    )
  }
  return (
    <div className="grid items-start gap-5 pt-2 md:grid-cols-3" data-testid="assistant-suggestions">
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title} className="grid gap-2">
          <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-muted">{g.title}</h2>
          {g.cards.map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={busy}
              onClick={c.run}
              data-testid={c.testid}
              className="flex min-h-14 items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2 text-left transition hover:border-primary hover:bg-surface2 active:scale-[0.99] disabled:opacity-60 motion-reduce:transition-none"
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary"><c.icon className="size-5" aria-hidden /></span>
              <span className="min-w-0">
                <span className="block truncate text-base font-semibold text-text">{c.label}</span>
                <span className="block truncate text-sm text-muted">{c.sub}</span>
              </span>
            </button>
          ))}
          {g.title === 'Purchases' && repeating && (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); onRepeat(supplier) }}>
              <input
                autoFocus
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
                placeholder="Supplier name"
                aria-label="Supplier for repeat purchase"
                data-testid="assistant-repeat-supplier"
                className="min-h-12 min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 text-base text-text"
              />
              <Button type="submit" disabled={busy || !supplier.trim()} data-testid="assistant-repeat" className="min-h-12">Repeat</Button>
            </form>
          )}
        </section>
      ))}
    </div>
  )
}
