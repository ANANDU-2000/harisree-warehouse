import { describe, expect, it } from 'vitest'
import { lineFromCatalog, planPrefill, prefillIdsFromParams, purchaseLink } from './links'

describe('purchase deep links', () => {
  it('builds and parses links', () => {
    expect(purchaseLink([])).toBe('/purchase/new')
    expect(purchaseLink(['a', 'a', ' b '])).toBe('/purchase/new?items=a%2Cb')
    expect(purchaseLink(['a'], { qty: 12 })).toBe('/purchase/new?items=a&qty=12')
    expect(prefillIdsFromParams(new URLSearchParams('itemId=x'))).toEqual(['x'])
    expect(prefillIdsFromParams(new URLSearchParams('catalogItemId=y&items=a,b'))).toEqual(['a', 'b', 'y'])
  })
  it('bag line carries kg per bag and per-kg landing', () => {
    const l = lineFromCatalog({ id: '1', name: 'RICE 50KG', default_unit: 'bag', default_kg_per_bag: 50, default_landing_cost: 2750, tax_percent: 5 }, 4)
    expect(l).toMatchObject({ catalogItemId: '1', qty: 4, unit: 'bag', landingCost: 2750, kgPerUnit: 50, landingCostPerKg: 55, taxPercent: 5 })
  })
  it('falls back to last purchase price and last supplier', () => {
    const p = planPrefill([{ id: '1', name: 'A', default_unit: 'kg', last_purchase_price: 60, last_supplier_id: 's9', default_supplier_ids: [] }, { id: '2', name: 'B', default_unit: 'kg', default_supplier_ids: ['s2'], default_broker_ids: ['b2'] }], ['1', '2'])
    expect(p.supplierId).toBe('s9'); expect(p.brokerId).toBe('b2'); expect(p.lines).toHaveLength(2); expect(p.lines[0]!.landingCost).toBe(60)
  })
})
