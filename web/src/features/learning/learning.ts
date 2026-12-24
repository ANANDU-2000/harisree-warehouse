/** What the app learned from the bills. Worked out on the server; staff never get a price. */
import { useQuery } from '@tanstack/react-query'
import { api, bizPath } from '@/api/client'

export interface Person { id: string; name: string; phone: string | null }
export interface Buy {
  purchase_id: string; human_id: string; booked: string; received: string | null
  qty: number; unit: string; kg: number | null; supplier: Person | null; broker: Person | null; buy?: number | null; sell?: number | null
}
export interface Usual {
  learning: boolean; bills: number; need?: number; supplier?: Person | null; broker?: Person | null
  price?: { low: number; high: number; next: number; unit: string; way: 'up' | 'down' | 'same' }
  qty?: { qty: number; unit: string }; every_days?: number; due_on?: string
}
export interface Memory { item_id: string; last: Buy | null; recent: Buy[]; usual: Usual; cheaper?: { supplier: Person | null; buy: number; unit: string; booked: string } }
export interface TypeMemory { suppliers: (Person & { bills: number })[]; brokers: (Person & { bills: number })[]; unit: string | null; bills: number }

export const itemMemory = (bid: string, itemId: string, supplierId?: string | null, brokerId?: string | null, signal?: AbortSignal) =>
  api<Memory>(bizPath(bid, `/catalog-items/${itemId}/buying-memory`), { query: { supplier_id: supplierId || undefined, broker_id: brokerId || undefined }, signal })
export const supplierUsualItems = (bid: string, supplierId: string) => api<{ id: string }[]>(bizPath(bid, `/learning/suppliers/${supplierId}/items`))

/** Extra help only: when it cannot be read the form works as before, without a message. */
export const useItemMemory = (bid: string, itemId: string | null | undefined, supplierId?: string | null, brokerId?: string | null) =>
  useQuery({ queryKey: ['stock', bid, 'memory', itemId, supplierId, brokerId], enabled: !!bid && !!itemId, staleTime: 60_000, retry: false, queryFn: ({ signal }) => itemMemory(bid, itemId!, supplierId, brokerId, signal) })
export const useTypeMemory = (bid: string, typeId: string | null | undefined, on = true) =>
  useQuery({ queryKey: ['stock', bid, 'type-memory', typeId], enabled: on && !!bid && !!typeId, staleTime: 60_000, retry: false, queryFn: ({ signal }) => api<TypeMemory>(bizPath(bid, `/learning/types/${typeId}`), { signal }) })

const PLURAL: Record<string, string> = { bag: 'bags', sack: 'bags', box: 'boxes', tin: 'tins', piece: 'pieces' }
export const unitWord = (n: number, u: string) => { const k = u.trim().toLowerCase(); return n === 1 ? k : PLURAL[k] ?? k }
export const telOf = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`
/** "12 Dec", with the year only when it is not this one, so two dates fit one line. */
export const shortDate = (iso: string) => { const d = new Date(iso); return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }) }
/** ₹5,900 or ₹41.25: paise only when there are any. */
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN', Number.isInteger(Math.round(n * 100) / 100) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
