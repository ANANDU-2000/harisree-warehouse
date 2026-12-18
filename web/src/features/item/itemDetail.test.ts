import { describe, expect, it } from 'vitest'
import { parseTradePurchase } from '@/features/purchase/domain/tradePurchase'
import {
  aggregateSuppliers, analyticsView, applyLedgerFilters, applyPurchaseRange, diffLabel, historyRows, itemDetailInitialTabIndex, itemDetailTabsForRole,
  itemTradeHistoryCommittedTotalsLine, itemTradeHistoryRows, itemTradeHistoryTotalsLine, snapshotFromStock, snapshotStatus, stockAdjustmentTypeLabel, timelineMatches,
} from './itemDetail'

describe('tab matrix', () => {
  it('staff get Overview+Activity, others add Purchases; ?tab aliases map like Dart', () => {
    expect(itemDetailTabsForRole(true).map((t) => t.id)).toEqual(['overview', 'activity'])
    expect(itemDetailTabsForRole(false).map((t) => t.id)).toEqual(['overview', 'purchases', 'activity'])
    expect(itemDetailInitialTabIndex('history', false)).toBe(2)
    expect(itemDetailInitialTabIndex('ledger', false)).toBe(1)
    expect(itemDetailInitialTabIndex('analytics', false)).toBe(0)
    expect(itemDetailInitialTabIndex('ledger', true)).toBe(1)
    expect(itemDetailInitialTabIndex('purchases', true)).toBe(0)
    expect(itemDetailInitialTabIndex(null, false)).toBe(0)
  })
})

describe('stock snapshot', () => {
  const base = { stock_unit: 'bag', current_stock: '10', opening_stock_qty: '2', reorder_level: '3' }
  it('derives status chip order: negative > pending > mismatch > out > low > healthy', () => {
    expect(snapshotStatus(snapshotFromStock({ ...base, current_stock: '-1' }))).toBe('negative')
    expect(snapshotStatus(snapshotFromStock({ ...base, needs_verification: true }))).toBe('pendingVerification')
    expect(snapshotStatus(snapshotFromStock({ ...base, physical_stock_qty: '8', physical_stock_difference_qty: '-2' }))).toBe('mismatch')
    expect(snapshotStatus(snapshotFromStock({ ...base, current_stock: '0' }))).toBe('outOfStock')
    expect(snapshotStatus(snapshotFromStock({ ...base, current_stock: '3' }))).toBe('lowStock')
    expect(snapshotStatus(snapshotFromStock(base))).toBe('healthy')
  })
  it('labels the difference', () => {
    expect(diffLabel(snapshotFromStock({ ...base, physical_stock_qty: '8', physical_stock_difference_qty: '-2' }))).toBe('2 BAG missing')
    expect(diffLabel(snapshotFromStock({ ...base, physical_stock_qty: '12', physical_stock_difference_qty: '2' }))).toBe('2 BAG extra')
    expect(diffLabel(snapshotFromStock(base))).toBe('No difference')
  })
  it('names adjustment types', () => {
    expect(stockAdjustmentTypeLabel('delivery_receive')).toBe('DELIVERED')
    expect(stockAdjustmentTypeLabel('physical_count')).toBe('VERIFICATION')
    expect(stockAdjustmentTypeLabel(null)).toBe('ADJUSTMENT')
    expect(stockAdjustmentTypeLabel('wet_loss')).toBe('WET LOSS')
  })
})

describe('analytics hint', () => {
  it('buckets by days remaining and handles empty / unset', () => {
    expect(analyticsView({ current_stock: '30', period_purchased_qty: '10' }, { period_usage_qty: '300' }).hint).toBe('Reorder immediately (≈3 days remaining).')
    expect(analyticsView({ current_stock: '70', period_purchased_qty: '10' }, { period_usage_qty: '300' }).hint).toBe('Reorder soon (≈7 days remaining).')
    expect(analyticsView({ current_stock: '150', period_purchased_qty: '10' }, { period_usage_qty: '300' }).hint).toBe('Plan reorder (≈15 days remaining).')
    expect(analyticsView({ current_stock: '400', period_purchased_qty: '10' }, { period_usage_qty: '300' }).hint).toContain('Stock looks healthy')
    expect(analyticsView({ current_stock: '5', period_purchased_qty: '5' }, {}).hint).toBe('Not enough movement data to predict reorder.')
    expect(analyticsView({ current_stock: '0', opening_stock_set_at: null }, {}).hint).toContain('Opening stock not set yet')
    expect(analyticsView({ current_stock: '3', opening_stock_set_at: 'x' }, {}).empty).toBe(true)
  })
})

describe('ledger / timeline / history filters', () => {
  const now = new Date('2026-12-18T10:00:00Z')
  const rows = [
    { kind: 'purchase_delivery', created_at: '2026-12-17T10:00:00Z' },
    { kind: 'physical_count', created_at: '2026-12-01T10:00:00Z' },
    { kind: 'damage', created_at: '2026-09-01T10:00:00Z' },
  ]
  it('filters ledger by range and kind', () => {
    expect(applyLedgerFilters(rows, '7d', 'All', now)).toHaveLength(1)
    expect(applyLedgerFilters(rows, '30d', 'All', now)).toHaveLength(2)
    expect(applyLedgerFilters(rows, 'All', 'Damage', now)).toHaveLength(1)
    expect(applyLedgerFilters(rows, 'All', 'Physical', now)[0]!.kind).toBe('physical_count')
  })
  it('matches timeline kind + text', () => {
    expect(timelineMatches({ kind: 'sale', title: 'Sold', actor_name: 'Ravi' }, 'Sales', 'ravi')).toBe(true)
    expect(timelineMatches({ kind: 'sale' }, 'Purchases', '')).toBe(false)
    expect(timelineMatches({ title: 'Count', kind: 'physical_count' }, 'Physical', 'nope')).toBe(false)
  })
  it('merges audit + physical newest first and applies Today / Physical', () => {
    const audit = [{ updated_at: '2026-12-18T08:00:00Z', old_qty: 5, new_qty: 7 }, { updated_at: '2026-12-10T08:00:00Z', old_qty: 1, new_qty: 5 }]
    const phys = [{ counted_at: '2026-12-18T09:00:00Z', system_qty: 7, counted_qty: 6 }]
    const all = historyRows(audit, phys, 'All time', now)
    expect(all.filtered).toHaveLength(3)
    expect(historyRows(audit, phys, 'Today', now).filtered).toHaveLength(2)
    expect(historyRows(audit, phys, 'Physical', now).filtered).toHaveLength(1)
  })
})

describe('purchase rows, totals and suppliers', () => {
  const line = (o: Record<string, unknown>) => ({ id: 'l', item_name: 'DAL 50KG', qty: '10', unit: 'bag', landing_cost: '2750', kg_per_unit: '50', landing_cost_per_kg: '55', catalog_item_id: 'c1', line_total: '27500', ...o })
  const p = (id: string, date: string, supplier: string, status: string, delivery: string, lines: unknown[]) =>
    parseTradePurchase({ id, human_id: `PUR-${id}`, purchase_date: date, supplier_name: supplier, derived_status: status, delivery_status: delivery, lines })
  const purchases = [
    p('a', '2026-12-01', 'Ravi', 'confirmed', 'stock_committed', [line({ qty: '10' })]),
    p('b', '2026-12-10', 'Ravi', 'confirmed', 'pending', [line({ id: 'l2', qty: '5', line_total: '15000' })]),
    p('c', '2026-12-12', 'Sita', 'confirmed', 'pending', [line({ id: 'l3', qty: '4', line_total: '8000' })]),
    p('d', '2026-12-13', 'Draft Co', 'draft', 'pending', [line({ id: 'l4' })]),
    p('e', '2026-12-14', 'Other', 'confirmed', 'pending', [line({ id: 'l5', catalog_item_id: 'zz' })]),
  ]
  it('keeps this item, skips drafts, sorts newest first, totals bags and committed', () => {
    const rows = itemTradeHistoryRows(purchases, 'c1', 'DAL 50KG')
    expect(rows.map((r) => r.purchaseId)).toEqual(['c', 'b', 'a'])
    expect(itemTradeHistoryTotalsLine(rows)).toBe('Bags 19')
    expect(itemTradeHistoryCommittedTotalsLine(rows)).toBe('Bags 10')
    expect(rows.find((r) => r.purchaseId === 'a')!.committed).toBe(true)
    expect(applyPurchaseRange(rows, 'All')).toHaveLength(3)
  })
  it('aggregates suppliers by qty with average and latest rate', () => {
    const rows = itemTradeHistoryRows(purchases, 'c1', 'DAL 50KG')
    const list = aggregateSuppliers(rows)
    expect(list.map((s) => s.name)).toEqual(['Ravi', 'Sita'])
    expect(list[0]).toMatchObject({ purchaseCount: 2, totalQty: 15 })
    expect(list[0]!.avgRate).toBeCloseTo(42500 / 15)
    expect(list[1]!.latestRate).toBe(2000)
  })
})
