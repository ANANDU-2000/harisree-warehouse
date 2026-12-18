import { describe, expect, it } from 'vitest'
import { parseTradePurchase } from '@/features/purchase/domain/tradePurchase'
import { buildTimelineEvents, chipRange, itemStatementFilename, ledgerSummary, lineKgEstimate, visibleLedgerPurchases } from './itemLedger'

const line = (o: Record<string, unknown> = {}) => ({ id: 'l', item_name: 'DAL 50KG', qty: '10', unit: 'bag', landing_cost: '2750', kg_per_unit: '50', landing_cost_per_kg: '55', catalog_item_id: 'c1', line_total: '27500', ...o })
const p = (id: string, date: string, supplier: string, lines: unknown[], extra: Record<string, unknown> = {}) =>
  parseTradePurchase({ id, human_id: `PUR-${id}`, purchase_date: date, supplier_name: supplier, total_amount: '27500', remaining: '1000', derived_status: 'confirmed', lines, ...extra })

describe('item ledger', () => {
  const now = new Date(2026, 11, 18)
  it('date chips', () => {
    expect(chipRange('This Month', now).from).toEqual(new Date(2026, 11, 1))
    expect(chipRange('3 Months', now).from).toEqual(new Date(2026, 8, 20))
    expect(chipRange('6 Months', now).from).toEqual(new Date(2026, 5, 22))
    expect(chipRange('All', now).from).toEqual(new Date(2020, 0, 1))
  })
  const rows = [p('a', '2026-12-05', 'Ravi Traders', [line()]), p('b', '2026-11-20', 'Sita', [line({ item_name: 'RICE' })])]
  it('filters by range and search (invoice, supplier, month, item)', () => {
    const r = chipRange('This Month', now)
    expect(visibleLedgerPurchases(rows, r.from, r.to, '').map((x) => x.id)).toEqual(['a'])
    const all = chipRange('All', now)
    expect(visibleLedgerPurchases(rows, all.from, all.to, 'sita').map((x) => x.id)).toEqual(['b'])
    expect(visibleLedgerPurchases(rows, all.from, all.to, 'nov').map((x) => x.id)).toEqual(['b'])
    expect(visibleLedgerPurchases(rows, all.from, all.to, 'pur-a').map((x) => x.id)).toEqual(['a'])
    expect(visibleLedgerPurchases(rows, all.from, all.to, 'rice').map((x) => x.id)).toEqual(['b'])
  })
  it('summarises totals, due and unit mix for this item only', () => {
    const s = ledgerSummary([rows[0]!, p('c', '2026-12-06', 'X', [line({ unit: 'kg', qty: '5' }), line({ catalog_item_id: 'zz', qty: '99' })])], 'c1')
    expect(s.count).toBe(2)
    expect(s.total).toBe(55000)
    expect(s.due).toBe(2000)
    expect(s.unitsLine).toBe('Bags 10 · KG 5')
  })
  it('kg estimate and filename', () => {
    const l = parseTradePurchase({ id: 'x', lines: [line({ unit: 'kg', qty: '7', kg_per_unit: null })] }).lines[0]!
    expect(lineKgEstimate(l)).toBe(7)
    expect(itemStatementFilename('Moong Dal 50kg!', new Date(2026, 11, 3))).toBe('Moong_Dal_50kg_Statement_03Dec2026.pdf')
  })
  it('timeline merges purchases and audits newest first with signed stock titles', () => {
    const ev = buildTimelineEvents(
      [{ stableKey: 'k', purchaseId: 'a', humanId: 'PUR-1', purchaseDate: new Date('2026-12-05'), supplierName: 'Ravi', itemName: 'D', qty: 10, unit: 'bag', kg: 0, rateInr: 0, amountInr: 0, purchaseRateDim: 'kg' }],
      [{ updated_at: '2026-12-10T10:00:00Z', old_qty: 10, new_qty: 7, reason: 'Damage' }, { created_at: '2026-12-01T10:00:00Z', old_qty: 0, new_qty: 4.5 }, { old_qty: 1, new_qty: 2 }],
    )
    expect(ev.map((e) => e.title)).toEqual(['Stock -3', 'Purchased 10 bag', 'Stock +4.5'])
    expect(ev[0]).toMatchObject({ negative: true, subtitle: 'Damage' })
    expect(ev[1]!.subtitle).toBe('PUR-1 · Ravi')
    expect(ev[2]!.subtitle).toBe('Stock update')
  })
})
