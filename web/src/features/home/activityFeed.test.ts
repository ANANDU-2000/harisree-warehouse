import { describe, expect, it } from 'vitest'
import { buildWarehouseActivity, dedupeActivityUnitsLine, deliveryUnitsLabel, humanDate, stockAuditActivityUnitsLine, unitsSubtitleFromLines } from './activityFeed'

const range = { start: new Date(2026, 11, 1), end: new Date(2026, 11, 18) }

describe('activityFeed (home_activity_units + _fetchHomeWarehouseActivity)', () => {
  it('units lines', () => {
    expect(unitsSubtitleFromLines([{ qty: 10, unit: 'bag', total_weight: 500 }, { qty: 2, unit: 'box' }])).toBe('10 BAGS · 2 BOXES · 500 KG')
    expect(unitsSubtitleFromLines([{ qty: 1, unit: 'bag', total_weight: 50 }])).toBe('50 KG')
    expect(unitsSubtitleFromLines([{ qty: 3, unit: 'pcs' }])).toBe('3 PCS')
    expect(stockAuditActivityUnitsLine({ old_qty: '10', new_qty: '7', unit: 'bag' })).toBe('-3 BAG')
    expect(stockAuditActivityUnitsLine({ old_qty: 1, new_qty: 1 })).toBeNull()
    expect(dedupeActivityUnitsLine('+10 BAG · 10 bags · 500 KG')).toBe('10 BAG · 500 KG')
    expect(deliveryUnitsLabel(null, 'PUR-0001')).toBe('—')
    expect(humanDate(new Date(2026, 11, 16, 9), new Date(2026, 11, 17, 8))).toBe('Yesterday')
    expect(humanDate(new Date(2026, 0, 5), new Date(2026, 11, 17))).toBe('5 Jan 2026')
  })

  it('merges a delivery audit into its purchase, keeps stock audits and staff logs, drops other kinds', () => {
    const items = buildWarehouseActivity(
      [
        { id: 'p1', human_id: 'PUR-0001', purchase_date: '2026-12-10', supplier_name: 'Ravi', delivery_status: 'stock_committed', total_amount: '27500', created_by_name: 'Anu', lines: [{ qty: 10, unit: 'bag', total_weight: 500 }] },
        { id: 'p2', human_id: 'PUR-0002', purchase_date: '2026-11-01' },
      ],
      [
        { reason: 'Purchase received (PUR-0001)', updated_at: '2026-12-11T10:00:00', updated_by_name: 'Babu', old_qty: 0, new_qty: 10, unit: 'bag', item_name: 'RICE' },
        { reason: 'Purchase received (PUR-0009)', updated_at: '2026-12-12T10:00:00', updated_by_name: 'Babu', old_qty: 0, new_qty: 4, unit: 'bag', item_name: 'DAL', item_id: 'i9' },
        { adjustment_type: 'correction', reason: 'count', updated_at: '2026-12-13T10:00:00', updated_by_name: 'Babu', old_qty: 10, new_qty: 8, unit: 'bag', item_name: 'RICE', item_id: 'i1' },
        { adjustment_type: 'sale', updated_at: '2026-12-13T11:00:00', old_qty: 8, new_qty: 7, item_name: 'RICE' },
      ],
      [{ created_at: '2026-12-14T09:00:00', qty: '5', unit: 'bag', item_name: 'SUGAR', item_id: 'i2', created_by_name: 'Staff' }],
      range, 200,
    )
    expect(items.map((i) => i.title)).toEqual(['Purchase quantity added', 'Stock corrected', 'Delivery committed — PUR-0009', 'Delivery verified'])
    const d = items[3]!
    expect(d).toMatchObject({ verifiedBy: 'Babu', createdBy: 'Anu', unitsLine: '10 BAGS · 500 KG', amountInr: 27500, routeId: 'p1' })
    expect(items[1]).toMatchObject({ kind: 'stock_correction', unitsLine: '2 BAG', routeId: 'i1' })
    expect(items[0]).toMatchObject({ kind: 'stock_quick_purchase', qtyChange: '+5 BAG' })
  })

  it('caps to maxItems', () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, purchase_date: '2026-12-05' }))
    expect(buildWarehouseActivity(rows, [], [], range, 15)).toHaveLength(15)
  })
})
