import { describe, expect, it } from 'vitest'
import { withSaved, type PhotoStep } from './photo'
import { draftOf, type Card } from './purchaseDraft'

const step = { kind: 'purchase', card: {}, draft: { lines: [{ ref: 'a:0', item: 'X' }, { ref: 'a:1', item: 'NEW 25KG' }] } } as unknown as PhotoStep

describe('forms from a photo', () => {
  it('gives a waiting purchase the items just saved, by line and not by name', () => {
    const [s] = withSaved([step], [{ id: 'id-1', name: 'RENAMED 25KG', ref: 'a:1' }])
    expect(s!.kind === 'purchase' && s!.draft.lines.map((l) => l.catalog_item_id)).toEqual([undefined, 'id-1'])
  })
  it('changes nothing when nothing was saved', () => { const q = [step]; expect(withSaved(q)).toBe(q) })
  it('does not call a rate "per bag" when nobody said so', () => {
    const line = (k: null | 'per_kg' | 'per_bag', rate: number | null = 44) => ({ item: { id: 'i', name: 'X' }, unit: 'bag', rate, rate_basis_key: k })
    const card = { supplier: { id: 's' }, terms: {}, lines: [line(null), line('per_kg'), line('per_bag'), line(null, null)] } as unknown as Card
    expect(draftOf(card).lines.map((l) => l.rate_basis)).toEqual([undefined, 'per kg', 'per bag', 'per bag'])
  })
})
