/** Items named like a bag ("SUGAR 50 KG") but kept in kg. Shows what each becomes; nothing changes until Fix is pressed. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, confirm, formatMoney, formatQty, toast } from '@/ui'

type PriceIs = 'bag' | 'kg'
interface Wrong { id: string; name: string; kg: number; stock: number; reorder: number; used: boolean; price: number | null; price_is: PriceIs; bag_price: Record<PriceIs, number | null> }
const SHOW = 6
const rs = (v: number) => formatMoney(v).replace(/\.00$/, '')

export function UnitCheck({ bid }: { bid: string }) {
  const qc = useQueryClient()
  const [all, setAll] = useState(false)
  const [says, setSays] = useState<Record<string, PriceIs>>({})
  const q = useQuery({ queryKey: ['stock', bid, 'wrong-units'], enabled: !!bid, queryFn: ({ signal }) => api<{ items: Wrong[] }>(bizPath(bid, '/learning/units'), { signal }) })
  const items = q.data?.items ?? []
  const isFor = (w: Wrong) => says[w.id] ?? w.price_is
  const fix = useMutation({
    mutationFn: (list: Wrong[]) => api<{ fixed: unknown[] }>(bizPath(bid, '/learning/units/fix'), { method: 'POST', body: { items: list.map((w) => ({ id: w.id, price_is: isFor(w) })) } }),
    onSuccess: (r) => { toast.success(`${r.fixed.length} ${r.fixed.length === 1 ? 'item' : 'items'} changed to bags`); void qc.invalidateQueries() },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  if (!items.length) return null
  const free = items.filter((w) => !w.used)
  const one = async (w: Wrong) => {
    const now = [
      w.stock > 0 && `Stock now says ${formatQty(w.stock)} kg. After this it says ${formatQty(w.stock)} bags. If that is wrong, count it again.`,
      w.reorder > 0 && `The reorder level becomes ${formatQty(w.reorder)} bags.`,
    ].filter(Boolean).join(' ')
    if (!w.used || (await confirm({ title: `Keep ${w.name} in bags?`, message: now || 'This item has bills. They stay as they are.', confirmLabel: 'Keep in bags' }))) fix.mutate([w])
  }
  const every = async () => {
    if (await confirm({ title: `Change ${free.length} items to bags?`, message: 'Each gets the bag size and price shown here. Items with stock, a reorder level or bills are left for you to fix one by one.', confirmLabel: `Fix ${free.length} items` })) fix.mutate(free)
  }
  return (
    <Card className="grid gap-3 p-4" data-testid="unit-check">
      <div>
        <h2 className="text-[17px] font-bold">Bags kept in kg: {items.length}</h2>
        <p className="text-[15px] leading-6 text-body">These names say a bag size, but the app keeps them in kg. So “100 bags” is refused and the price can be read wrongly. Check the new price, then press Fix.</p>
      </div>
      <ul className="divide-y divide-border">{(all ? items : items.slice(0, SHOW)).map((w) => {
        const price = w.bag_price[isFor(w)]
        return (
          <li key={w.id} data-testid="wrong-unit" className="flex items-center gap-3 py-2.5">
            <span className="min-w-0 flex-1">
              <b className="block font-semibold break-words">{w.name}</b>
              <span className="block text-[15px] text-body">{formatQty(w.kg)} kg bag{price ? <>, <b className="text-text">{rs(price)}</b> a bag</> : ', no price'}{w.stock > 0 ? `, stock ${formatQty(w.stock)}` : ''}</span>
              {w.price != null && <button type="button" onClick={() => setSays((s) => ({ ...s, [w.id]: isFor(w) === 'bag' ? 'kg' : 'bag' }))} className="min-h-10 text-left text-[15px] font-semibold text-link">{rs(w.price)} was for a {isFor(w)}. Change</button>}
            </span>
            <Button small variant="secondary" disabled={fix.isPending} onClick={() => void one(w)} aria-label={`Fix ${w.name}`}>Fix</Button>
          </li>
        )
      })}</ul>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {free.length > 1 && <Button disabled={fix.isPending} data-testid="fix-all-units" onClick={() => void every()}>{fix.isPending ? 'Fixing…' : `Fix ${free.length} items`}</Button>}
        {items.length > SHOW && <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="min-h-11 font-semibold text-link">{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
      </div>
    </Card>
  )
}
