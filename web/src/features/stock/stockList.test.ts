import { describe, expect, it } from 'vitest'
import { buildStockChangesFeed, feedRowView } from './stockChanges'
import {
  countActiveFilters, countedLine, deliveryIndicator, EMPTY_OP, filterStockListClient, formatStockQtyForUnit, initialStockQuery,
  inHandLabel, prepareStockItems, scopedCounts, scopedFetchStatus, sortStockListOperational, statusCountsFromSummary, stockCsv,
  planCell, stockPeriodStrings, stockQueryParams, suggestOrderQty,
} from './stockList'

const now = new Date(2026, 11, 17, 12, 0, 0)

describe('stock list query', () => {
  it('bootstraps like stock_page: recent sort, period on, route status mapping', () => {
    const q = initialStockQuery('allTime', 'low', now)
    expect(q).toMatchObject({ perPage: 50, sort: 'recent', includePeriod: true, status: 'shortage', periodStart: '1970-01-01' })
    expect(initialStockQuery('allTime', 'out', now).status).toBe('out')
    expect(initialStockQuery('allTime', 'weird', now).status).toBe('all')
    expect(stockPeriodStrings('week', now)).toEqual({ periodStart: '2026-12-11', periodEnd: '2026-12-17' })
    const p = stockQueryParams({ ...q, periodStart: '2026-12-11', periodEnd: '2026-12-17' }, { ...EMPTY_OP, missingBarcodeOnly: true, unit: 'bag' })
    expect(p).toMatchObject({ page: 1, per_page: 50, include_period: true, missing_barcode: true, unit: 'bag', period_start: '2026-12-11', date_to: '2026-12-17' })
    expect(p).not.toHaveProperty('reorder_only')
  })

  it('counts filters and maps status summary / scoped totals', () => {
    const q = initialStockQuery('allTime', null, now)
    expect(countActiveFilters({ ...q, status: 'out', subcategory: 'X' }, { ...EMPTY_OP, reorderOnly: true })).toBe(3)
    expect(statusCountsFromSummary({ total_items: 9, low_stock: 2, critical_stock: 1, out_of_stock: 4, active_out_of_stock: 3, not_counted: 5 }))
      .toMatchObject({ all: 9, low: 2, critical: 1, out: 3, not_counted: 5 })
    expect(scopedFetchStatus('low')).toBe('shortage')
    expect(scopedCounts('shortage', 7)).toEqual({ all: 0, low: 7, critical: 0, out: 0 })
  })
})

describe('client filter + operational sort', () => {
  const rows = [
    { id: 'a', name: 'Zeera', stock_status: 'healthy', current_stock: 5, reorder_level: 10, unit: 'bag', days_since_last_purchase: 3 },
    { id: 'b', name: 'Atta', stock_status: 'out', current_stock: 0, reorder_level: 0, unit: 'kg', missing_barcode: true },
    { id: 'c', name: 'Rice', stock_status: 'healthy', current_stock: 50, reorder_level: 0, unit: 'bag', last_stock_updated_at: '2026-12-16T10:00:00Z', days_since_last_purchase: 1 },
  ]
  it('filters reorder / unit / missing barcode', () => {
    expect(filterStockListClient(rows, { ...EMPTY_OP, reorderOnly: true }).map((r) => r.id)).toEqual(['a'])
    expect(filterStockListClient(rows, { ...EMPTY_OP, unit: 'bag' }).map((r) => r.id)).toEqual(['a', 'c'])
    expect(filterStockListClient(rows, { ...EMPTY_OP, missingBarcodeOnly: true }).map((r) => r.id)).toEqual(['b'])
  })
  it('sorts by warehouse key for name, by API sort otherwise, prefix rank first', () => {
    expect(sortStockListOperational(rows, '', 'name').map((r) => r.id)).toEqual(['c', 'b', 'a'])
    expect(sortStockListOperational(rows, '', 'recent').map((r) => r.id)).toEqual(['c', 'a', 'b'])
    expect(sortStockListOperational(rows, '', 'stock_desc').map((r) => r.id)).toEqual(['c', 'a', 'b'])
    expect(sortStockListOperational(rows, 'ze', 'name').map((r) => r.id)[0]).toBe('a')
    const q = initialStockQuery('allTime', null, now)
    expect(prepareStockItems(rows, { ...q, supplier: '' }, EMPTY_OP, 'all', '', now)).toHaveLength(3)
  })
})

describe('row metrics', () => {
  it('formats qty per unit, in hand, delivery and counted lines', () => {
    expect(formatStockQtyForUnit('BAG', 1234.6)).toBe('1,235')
    expect(formatStockQtyForUnit('KG', 12.5)).toBe('12.5')
    expect(inHandLabel({ current_stock: 70, in_hand: '67', unit: 'bag' })).toBe('67')
    expect(inHandLabel({ current_stock: 10, unit: 'bag' })).toBe('10')
    expect(countedLine({ current_stock: 10 }, now)).toBe('Not checked yet')
    expect(deliveryIndicator({ has_pending_order: true }, now)).toBe('pending')
    expect(deliveryIndicator({ last_purchase_human_id: 'P1', last_purchase_delivered: true, last_purchase_at: '2026-12-15T10:00:00Z' }, now)).toBe('delivered')
    expect(deliveryIndicator({ last_purchase_human_id: 'P1', last_purchase_delivered: true, last_purchase_at: '2026-11-01T10:00:00Z' }, now)).toBe('none')
    expect(countedLine({ physical_stock_counted_by: 'Ravi', physical_stock_counted_at: new Date(now.getTime() - 2 * 3600_000).toISOString() }, now)).toBe('Checked 2h ago by Ravi')
    expect(stockCsv([{ name: 'A "x"', current_stock: '5', reorder_level: 0 }]).split('\n')[1]).toBe('"A ""x""","","","",5.0,5.0,0.0,0.0,0.0,""')
  })
})

describe('stock changes feed', () => {
  it('merges audit + physical rows newest first and filters today physical', () => {
    const audit = [{ id: '1', item_name: 'Rice', old_qty: 0, new_qty: 10, adjustment_type: 'purchase', reason: 'Purchase received (P1)', updated_at: '2026-12-17T05:00:00Z', updated_by_name: 'Owner' }]
    const physical = [{ id: '2', item_name: 'Atta', counted_qty: 4, system_qty: 5, unit: 'bag', counted_at: '2026-12-17T06:00:00Z' }]
    const all = buildStockChangesFeed(audit, physical, 'allTime', 'all', now)
    expect(all.map((r) => r.id)).toEqual(['2', '1'])
    expect(buildStockChangesFeed(audit, physical, 'allTime', 'todayPhysical', now).map((r) => r.id)).toEqual(['2'])
    expect(feedRowView(all[1]!, now)).toMatchObject({ trailing: '+10', tone: 'success' })
    expect(feedRowView(all[0]!, now)).toMatchObject({ trailing: '4 bag', physical: true })
  })
})

describe('purchase plan column', () => {
  it('suggests what is needed to reach the reorder level, net of pending', () => {
    expect(suggestOrderQty({ reorder_level: 20, current_stock: 4, pending_delivery_qty: 6 })).toBe(10)
    expect(suggestOrderQty({ reorder_level: 20, current_stock: 25 })).toBe(0)
    expect(suggestOrderQty({ reorder_level: 10.2, current_stock: 0 })).toBe(11)
  })
  it('pending truck wins, low items show an order hint, healthy items show nothing', () => {
    expect(planCell({ unit: 'bag', current_stock: 0, pending_delivery_qty: 3 })).toMatchObject({ kind: 'pending', sub: 'on the way' })
    expect(planCell({ unit: 'bag', stock_status: 'low', reorder_level: 10, current_stock: 4 })).toMatchObject({ kind: 'order', qty: 6 })
    expect(planCell({ unit: 'bag', stock_status: 'out', current_stock: 0, last_purchase_at: '2026-01-01' })).toMatchObject({ kind: 'order', primary: 'Order', qty: 0 })
    expect(planCell({ unit: 'bag', stock_status: 'out', current_stock: 0 })).toMatchObject({ kind: 'none' }) // never stocked
    expect(planCell({ unit: 'bag', stock_status: 'healthy', current_stock: 50, reorder_level: 10 }).kind).toBe('none')
  })
})
