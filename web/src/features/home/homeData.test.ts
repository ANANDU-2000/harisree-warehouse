import { describe, expect, it } from 'vitest'
import { homeApiRange, homeInr, parseHomeOverview, pipelineBuckets, pipelinePending, refreshAgo, shortWarehouseName, unitsLine, warehouseCode } from './homeData'

describe('homeData', () => {
  const now = new Date(2026, 11, 17, 15, 0)
  it('period ranges match homePeriodRange (inclusive API dates)', () => {
    expect(homeApiRange('today', null, now)).toEqual({ from: '2026-12-17', to: '2026-12-17' })
    expect(homeApiRange('week', null, now)).toEqual({ from: '2026-12-11', to: '2026-12-17' })
    expect(homeApiRange('month', null, now)).toEqual({ from: '2026-11-18', to: '2026-12-17' })
    expect(homeApiRange('year', null, now)).toEqual({ from: '2026-01-01', to: '2026-12-17' })
    expect(homeApiRange('allTime', null, now)).toEqual({ from: '1970-01-01', to: '2099-12-31' })
    expect(homeApiRange('custom', { start: new Date(2026, 1, 3), endInclusive: new Date(2026, 1, 9) }, now)).toEqual({ from: '2026-02-03', to: '2026-02-09' })
  })

  it('parses the overview snapshot and operational bundle', () => {
    const d = parseHomeOverview({
      summary: { deals: 2, total_purchase: '38500', total_landing: '38500', total_selling: '0', pending_delivery_count: 2, supplier_count: 1 },
      unit_totals: { total_bags: '14', total_kg: '700' },
      stock_in_hand: { bags: 14, kg: 0, item_count: 1, total_value_inr: 38500 },
      home_operational: { stock_status_counts: { low: 1, critical: 2, out: 3 }, warehouse_alerts: { pending_deliveries: 2, missing_barcode: 4 }, delivery_pipeline: { pending: 2, stale: 1 }, notifications_unread: 5 },
    })
    expect(d).toMatchObject({ purchaseCount: 2, totalPurchase: 38500, totalProfit: -38500, totalBags: 14, totalKg: 700, supplierCount: 1 })
    expect(d.operational?.stockStatusCounts).toEqual({ low: 1, critical: 2, out: 3 })
    expect(d.operational?.warehouseAlerts.missingBarcode).toBe(4)
    expect(pipelinePending(d.operational?.deliveryPipeline)).toBe(2)
    expect(pipelineBuckets(d.operational!.deliveryPipeline).stale).toBe(1)
    expect(unitsLine(d.stockInHand!)).toBe('14 BAGS')
    expect(unitsLine({ bags: 1, boxes: 2, tins: 0, kg: 2.5 })).toBe('1 BAG · 2 BOXES · 2.5 KG')
  })

  it('formatters follow home_formatters.dart', () => {
    expect(homeInr(38500)).toBe('₹38,500')
    expect(refreshAgo(now.getTime() - 5 * 60_000, now.getTime())).toBe('5m ago')
    expect(warehouseCode('ab12-cd34')).toBe('WH-AB12')
    expect(shortWarehouseName('Harisree Purchase Agency')).toBe('Harisree')
  })

})
