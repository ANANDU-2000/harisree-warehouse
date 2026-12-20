/** Ports of hexa_api_contacts.dart + trade_purchase_ledger_cards.dart totals + contacts_page.dart helpers. */
import { useQuery } from '@tanstack/react-query'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'
import { listTradePurchases } from '@/features/purchase/api'
import { parseTradePurchase, type TradePurchase } from '@/features/purchase/domain/tradePurchase'
import { lineKgEstimate } from '@/features/item/itemLedger'

export type Obj = Record<string, unknown>
const str = (v: unknown) => (v == null ? '' : String(v))
export const contactKeys = { suppliers: (b: string) => ['contacts', b, 'suppliers'] as const, brokers: (b: string) => ['contacts', b, 'brokers'] as const, all: (b: string) => ['contacts', b] as const }

export const listSuppliers = (bid: string, signal?: AbortSignal) => api<Obj[]>(bizPath(bid, '/suppliers'), { signal })
export const listBrokers = (bid: string, signal?: AbortSignal) => api<Obj[]>(bizPath(bid, '/brokers'), { signal })
export const getSupplier = (bid: string, id: string, signal?: AbortSignal) => api<Obj>(bizPath(bid, `/suppliers/${id}`), { signal })
export const getBroker = (bid: string, id: string, signal?: AbortSignal) => api<Obj>(bizPath(bid, `/brokers/${id}`), { signal })
export const brokerLinkedSuppliers = (bid: string, id: string, signal?: AbortSignal) => api<Obj[]>(bizPath(bid, `/brokers/${id}/linked-suppliers`), { signal })
export const brokerMetrics = (bid: string, id: string, from: string, to: string, signal?: AbortSignal) => api<Obj>(bizPath(bid, `/brokers/${id}/metrics`), { signal, query: { from, to } })
export const deleteSupplier = (bid: string, id: string) => api<void>(bizPath(bid, `/suppliers/${id}`), { method: 'DELETE' })
export const deleteBroker = (bid: string, id: string) => api<void>(bizPath(bid, `/brokers/${id}`), { method: 'DELETE' })
export const createSupplier = (bid: string, body: Obj) => api<Obj>(bizPath(bid, '/suppliers'), { method: 'POST', body })
export const updateSupplier = (bid: string, id: string, body: Obj) => api<Obj>(bizPath(bid, `/suppliers/${id}`), { method: 'PATCH', body })
export const createBroker = (bid: string, body: Obj) => api<Obj>(bizPath(bid, '/brokers'), { method: 'POST', body })
export const updateBroker = (bid: string, id: string, body: Obj) => api<Obj>(bizPath(bid, `/brokers/${id}`), { method: 'PATCH', body })

export function useSuppliers() { const bid = useBusinessId(); return useQuery({ queryKey: contactKeys.suppliers(bid), enabled: !!bid, staleTime: 60_000, queryFn: ({ signal }) => listSuppliers(bid, signal) }) }
export function useBrokers() { const bid = useBusinessId(); return useQuery({ queryKey: contactKeys.brokers(bid), enabled: !!bid, staleTime: 60_000, queryFn: ({ signal }) => listBrokers(bid, signal) }) }

/** All purchases for one supplier/broker (pages of 200 like the Dart detail pages). */
export async function listEntityPurchases(bid: string, kind: 'supplier' | 'broker', id: string, signal?: AbortSignal): Promise<TradePurchase[]> {
  const out: TradePurchase[] = []
  for (let off = 0; off < 20000; off += 200) {
    const rows = await listTradePurchases(bid, { limit: 200, offset: off, status: 'all', includeLines: true, supplierId: kind === 'supplier' ? id : null, brokerId: kind === 'broker' ? id : null, signal })
    if (!rows.length) break
    out.push(...rows.map(parseTradePurchase))
    if (rows.length < 200) break
  }
  return out
}

/** defaultActiveBill: draft/cancelled bills are excluded from ledger totals. */
export const isActiveBill = (p: TradePurchase) => p.derivedStatus !== 'draft' && p.derivedStatus !== 'cancelled' && p.storedStatus !== 'draft' && p.storedStatus !== 'cancelled'
export function ledgerMoneyKgTotals(trades: TradePurchase[], include: (p: TradePurchase) => boolean = isActiveBill) {
  let bills = 0, spend = 0, unpaid = 0, kg = 0
  for (const p of trades) { if (!include(p)) continue; bills++; spend += p.totalAmount; unpaid += p.remaining; for (const l of p.lines) kg += lineKgEstimate(l) }
  return { bills, spend, unpaid, kg }
}
export function ledgerContainerHints(trades: TradePurchase[], include: (p: TradePurchase) => boolean = isActiveBill) {
  let bags = 0, boxes = 0, tins = 0
  for (const p of trades) {
    if (!include(p)) continue
    for (const l of p.lines) { const u = l.unit.trim().toLowerCase(); if (u.includes('bag')) bags += l.qty; if (u.includes('box')) boxes += l.qty; if (u.includes('tin')) tins += l.qty }
  }
  return { bags, boxes, tins }
}

const AVATARS = ['#1A6B8A', '#0D3D56', '#5C6BC0', '#00796B', '#6D4C41', '#AD1457']
export function avatarColor(seed: string): string {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) & 0x7fffffff
  return AVATARS[h % AVATARS.length]!
}
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0]!.length >= 2 ? parts[0]!.slice(0, 2).toUpperCase() : parts[0]![0]!.toUpperCase()
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase()
}
export const contactMatches = (c: Obj, q: string) => !q || [c.name, c.phone, c.location, c.gst_number].some((v) => str(v).toLowerCase().includes(q.toLowerCase()))
export const fmtKg = (v: number) => (v <= 0 ? '—' : v >= 1000 ? `${(v / 1000).toFixed(2)} t` : v === Math.round(v) ? `${Math.round(v)} kg` : `${v.toFixed(1)} kg`)
export const brokerCommissionLabel = (b: Obj) => {
  const v = Number(b.commission_value)
  const t = str(b.commission_type).toLowerCase()
  if (!Number.isFinite(v) || b.commission_value == null) return ''
  return t === 'percent' ? `${v === Math.round(v) ? Math.round(v) : v.toFixed(1)}%` : `₹${v === Math.round(v) ? Math.round(v) : v.toFixed(0)}`
}
