/** New items for the catalog: the form as the server sends it, and the draft that goes back. */
import type { Candidate, Issue, Resolved } from './purchaseDraft'

export type Basis = 'per_kg' | 'per_unit'
export interface NewItem {
  name: string
  unit: string | null
  /** kg in one bag, pieces in one box, kg or litres in one tin */
  size: number | null
  size_unit: 'kg' | 'litre'
  no_size: boolean
  type: Resolved & { suggested?: boolean }
  /** an item with this or almost this name is there already */
  same: { id: string; name: string; exact: boolean } | null
  is_new: boolean
  /** rates are missing for people who may not see them */
  buy?: number | null
  sell?: number | null
  basis?: Basis
  sell_basis?: Basis | null
  note?: string | null
  reorder: number | null
  hsn: string | null
  tax: number | null
  /** the line of a photo it came from */
  ref?: string | null
}
export interface SavedItem { id: string; name: string; ref?: string }
export interface ItemCardData {
  supplier: Resolved
  broker: Resolved
  lines: NewItem[]
  issues: Issue[]
  ready: boolean
  money: boolean
  types: Candidate[]
  /** who items like these usually come from: linked only after a tap */
  offer: { supplier?: Candidate; broker?: Candidate }
  request_id: string
}

export function itemDraftOf(c: ItemCardData) {
  return {
    supplier_id: c.supplier.id, supplier: c.supplier.name, broker_id: c.broker.id, broker: c.broker.name, request_id: c.request_id,
    lines: c.lines.map(({ type, ...l }) => ({ ...l, same: undefined, note: undefined, type_id: type.id, type: type.name })),
  }
}
export type ItemDraft = ReturnType<typeof itemDraftOf>

export const newLine = (from?: NewItem): NewItem => ({
  name: '', unit: from?.unit ?? null, size: null, size_unit: from?.size_unit ?? 'kg', no_size: false, same: null, is_new: false, reorder: null, hsn: from?.hsn ?? null, tax: from?.tax ?? null,
  type: from?.type.id ? { ...from.type } : { id: null, name: '', state: 'missing', candidates: [] },
})
