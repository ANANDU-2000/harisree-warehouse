/** The purchase form as the server sends it, and the draft that goes back. Used by the chat card and the live talk. */
export interface Candidate { id: string; name: string }
export interface Resolved { id: string | null; name: string; state: 'ok' | 'choose' | 'missing'; candidates: Candidate[] }
export interface CardLine {
  item: Resolved
  qty: number | null
  unit: string | null
  rate: number | null
  rate_basis_key: 'per_kg' | 'per_bag' | 'per_unit' | null
  rate_basis: string | null
  kg_per_bag: number | null
  tax_percent: number | null
  /** What we sell it at. Not needed to save. `note`: what looks wrong about it, in words. */
  selling_rate: number | null
  selling_basis_key: 'per_kg' | 'per_bag' | 'per_unit' | null
  selling_note: string | null
  /** the prices of last time, said the way this line is */
  hint: { rate: number | null; sell: number | null; basis: 'per_kg' | 'per_bag' | 'per_unit' } | null
  same_rate?: boolean
  same_selling_rate?: boolean
  no_selling_rate?: boolean
  last_rate: { rate: number | null; unit: string | null; per_kg: number | null; date: string | null } | null
  issues: Issue[]
  /** read from a photo: which line of it, and what could not be read there */
  ref?: string
  check?: string[]
}
export interface Issue { line: number | null; field: string; message: string }
export interface Terms {
  broker_id: string | null
  broker_name?: string | null
  payment_days: number | null
  commission_mode: string | null
  commission_percent: number | null
  commission_money: number | null
  freight_amount: number | null
  freight_type: string | null
  discount: number | null
}
export interface Card {
  supplier: Resolved
  lines: CardLine[]
  purchase_date: string
  invoice_number: string | null
  gst_inclusive: boolean
  confirm_date: boolean
  terms: Terms
  /** a spoken broker name that still has to be picked */
  broker?: Resolved | null
  request_id: string
  total: number | null
  issues: Issue[]
  ready: boolean
  /** a price nobody gave is asked for, not filled in from last time */
  ask_rates?: boolean
  /** read from a photo: the total written there, and whether it had a date */
  photo?: { total: number | null; no_date: boolean }
}

/** The screen's state as the draft the server understands. A picked name keeps its id; an unpicked one is sent as the words.
 *  freshTerms: another supplier was picked, so the server fills in that one's usual broker and payment days. */
export function draftOf(c: Card, freshTerms = false) {
  const terms: Partial<Terms> = { ...c.terms }
  delete terms.broker_name // display only
  return {
    supplier_id: c.supplier.id ?? undefined,
    supplier: c.supplier.id ? undefined : c.supplier.name,
    lines: c.lines.map((l) => ({
      catalog_item_id: l.item.id ?? undefined,
      item: l.item.id ? undefined : l.item.name,
      qty: l.qty,
      unit: l.unit,
      rate: l.rate,
      rate_basis: l.unit === 'bag' ? (l.rate_basis_key === 'per_kg' ? 'per kg' : l.rate_basis_key || l.rate == null ? 'per bag' : undefined) : undefined, // not known: the server asks
      selling_rate: l.selling_rate ?? undefined,
      selling_rate_basis: l.selling_basis_key ?? undefined,
      same_rate: l.same_rate || undefined,
      same_selling_rate: l.same_selling_rate || undefined,
      no_selling_rate: l.no_selling_rate || undefined,
      ref: l.ref,
      check: l.check,
    })),
    purchase_date: c.purchase_date,
    invoice_number: c.invoice_number ?? undefined,
    gst_inclusive: c.gst_inclusive,
    confirm_date: c.confirm_date,
    broker: c.broker && !c.broker.id && c.broker.name ? c.broker.name : undefined,
    terms: freshTerms ? undefined : terms,
    request_id: c.request_id,
    ask_rates: c.ask_rates || undefined,
    photo: c.photo,
  }
}

export type Draft = ReturnType<typeof draftOf>
