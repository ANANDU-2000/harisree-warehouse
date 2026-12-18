import { describe, expect, it } from 'vitest'
import { parseTradePurchase } from '@/features/purchase/domain/tradePurchase'
import { filteredRows, flattenForItem, ledgerLineDisplayRate, ledgerTradeLineWeightKg, rowMatchesSearch } from './ledger'

const line = (o: Record<string, unknown>) => ({ id: 'l1', item_name: 'DAL 50KG', qty: '10', unit: 'bag', landing_cost: '2750', kg_per_unit: '50', landing_cost_per_kg: '55', catalog_item_id: 'c1', ...o })
const purchase = (id: string, date: string, lines: unknown[]) =>
  parseTradePurchase({ id, human_id: `PUR-${id}`, purchase_date: date, supplier_name: 'Ravi Traders', lines })

describe('ledger flatten', () => {
  it('keeps only the item lines, dedups, sorts newest first', () => {
    const a = purchase('a', '2026-12-01', [line({ id: 'l1' }), line({ id: 'l2', catalog_item_id: 'other' })])
    const b = purchase('b', '2026-12-10', [line({ id: 'l3', qty: '4' })])
    const rows = flattenForItem('c1', [a, b])
    expect(rows.map((r) => r.purchaseId)).toEqual(['b', 'a'])
    expect(flattenForItem('c1', [a, b], rows)).toHaveLength(2)
    expect(rows[1]).toMatchObject({ amountInr: 27500, kg: 500, rateInr: 55 })
  })
  it('weights: box/tin count-only, kg = qty, bag uses kg_per_unit', () => {
    const p = purchase('x', '2026-12-01', [line({ unit: 'box', kg_per_unit: null }), line({ id: 'k', unit: 'kg', item_name: 'SUGAR', kg_per_unit: null, qty: '7' })])
    expect(ledgerTradeLineWeightKg(p.lines[0]!)).toBe(0)
    expect(ledgerTradeLineWeightKg(p.lines[1]!)).toBe(7)
    expect(ledgerLineDisplayRate(p.lines[1]!, 0)).toBe(0)
  })
  it('search matches item, supplier, bill id and purchase id', () => {
    const [r] = flattenForItem('c1', [purchase('abc', '2026-12-01', [line({})])])
    for (const q of ['dal', 'ravi', 'pur-abc', 'ABC', '']) expect(rowMatchesSearch(r!, q)).toBe(true)
    expect(rowMatchesSearch(r!, 'nope')).toBe(false)
    expect(filteredRows([r!], 'nope')).toHaveLength(0)
  })
})
