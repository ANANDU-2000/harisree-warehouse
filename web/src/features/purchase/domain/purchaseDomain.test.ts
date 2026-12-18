import { describe, expect, it } from 'vitest'
import { catalogFuzzyScore } from '@/lib/fuzzy'
import { agingBandFromDays, agingChipLabel } from './deliveryAging'
import { buildGroupedHistory, csvCell, exportCsv, matchesDuePrimary, visibleSorted } from './historyPipeline'
import { formatPackagedQty, formatRangePackLine, purchasePackSummary } from './packDisplay'
import { catalogStockUnit, deriveTradeUnitType, findPurchaseStockCommitIssues } from './stockCommitPreflight'
import { parseTradePurchase } from './tradePurchase'
import { filtersFromRoute, tradeListApiStatus } from '../state/historyFilters'

const iso = (daysAgo: number) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const mk = (o: Record<string, unknown>) => parseTradePurchase({ id: String(Math.random()), human_id: 'PUR-1', purchase_date: iso(0), total_amount: '100', paid_amount: '0', status: 'confirmed', derived_status: 'confirmed', delivery_status: 'pending', ...o })
const base = { primary: 'all', secondary: null, undeliveredSort: false, supplierContains: null, brokerContains: null, packKind: null, search: '' }

describe('fuzzy (catalog_fuzzy.dart)', () => {
  it('contains → 100, word prefixes → 82, typo distance otherwise', () => {
    expect(catalogFuzzyScore('sug', 'Sugar 50kg')).toBe(100)
    expect(catalogFuzzyScore('sug 50', 'sugar 50kg')).toBe(82)
    expect(catalogFuzzyScore('sugr', 'sugar')).toBe(66)
    expect(catalogFuzzyScore('', 'x')).toBe(100)
  })
})

describe('history pipeline (purchase_home_page.dart)', () => {
  it('api status only forwards server-filterable values', () => {
    expect(tradeListApiStatus('paid', null)).toBe('paid')
    expect(tradeListApiStatus('due', null)).toBeNull()
    expect(tradeListApiStatus('all', 'overdue')).toBe('overdue')
    expect(tradeListApiStatus('all', 'pending')).toBeNull()
  })
  it('route sync maps filter and delivery_status', () => {
    expect(filtersFromRoute(new URLSearchParams('filter=due_today'))).toEqual({ primary: 'due', secondary: null })
    expect(filtersFromRoute(new URLSearchParams('delivery_status=staff_verified'))).toMatchObject({ primary: 'delivery_commit' })
    expect(filtersFromRoute(new URLSearchParams('filter=pending_delivery'))).toMatchObject({ undeliveredSort: true })
    expect(filtersFromRoute(new URLSearchParams('filter=bogus'))).toMatchObject({ primary: 'all' })
  })
  it('sorts overdue first, then due today, then pending by age', () => {
    const overdue = mk({ derived_status: 'overdue', human_id: 'A' })
    const oldPending = mk({ purchase_date: iso(9), human_id: 'B' })
    const newPending = mk({ purchase_date: iso(1), human_id: 'C' })
    const paid = mk({ derived_status: 'paid', delivery_status: 'stock_committed', human_id: 'D' })
    const out = visibleSorted([paid, newPending, oldPending, overdue], base)
    expect(out.map((p) => p.humanId)).toEqual(['A', 'B', 'C', 'D'])
  })
  it('stale and stuck filters use the 30 / 6 day cut-offs', () => {
    const stale = mk({ purchase_date: iso(31) })
    const stuck = mk({ purchase_date: iso(7) })
    const fresh = mk({ purchase_date: iso(2) })
    expect(visibleSorted([stale, stuck, fresh], { ...base, primary: 'delivery_stale' })).toEqual([stale])
    expect(visibleSorted([stale, stuck, fresh], { ...base, primary: 'pending_delivery' }).length).toBe(2)
    expect(visibleSorted([stuck, fresh], { ...base, primary: 'delivery_stuck' })).toEqual([stuck])
  })
  it('due primary excludes paid/draft and keeps unpaid confirmed', () => {
    expect(matchesDuePrimary(mk({ remaining: '100' }))).toBe(true)
    expect(matchesDuePrimary(mk({ derived_status: 'paid' }))).toBe(false)
  })
  it('groups by Today / Yesterday / This week', () => {
    const g = buildGroupedHistory([mk({ purchase_date: iso(3) }), mk({}), mk({ purchase_date: iso(1) })])
    expect(g.filter((e) => e.kind === 'header').map((e) => (e.kind === 'header' ? e.label : ''))).toEqual(['Today', 'Yesterday', 'This week'])
  })
  it('csv export quotes commas and quotes', () => {
    expect(csvCell('A, "B"')).toBe('"A, ""B"""')
    expect(exportCsv([mk({ supplier_name: 'X' })]).split('\n')[0]).toBe('human_id,purchase_date,supplier,total_inr,remaining_inr,status')
  })
  it('aging bands escalate at 1, 3 and 7 days', () => {
    expect([0, 2, 6, 7].map(agingBandFromDays)).toEqual(['neutral', 'warning', 'strong', 'critical'])
    expect(agingChipLabel(0, 'neutral')).toBe('Awaiting · today')
  })
})

describe('pack display (line_display.dart)', () => {
  it('rolls bag kg into one segment', () => {
    const p = mk({ lines: [{ id: '1', item_name: 'SUGAR', qty: '80', unit: 'bag', kg_per_unit: '50', landing_cost: '1' }, { id: '2', item_name: 'X', qty: '95', unit: 'kg', landing_cost: '1' }] })
    expect(purchasePackSummary(p)).toBe('80 bags • 4,095 kg')
    expect(formatPackagedQty('box', 1)).toBe('1 BOX')
    expect(formatRangePackLine({ purchaseCount: 1, totalInr: 0, bags: 0, boxes: 0, tins: 0, kg: 0 })).toBe('—')
  })
})

describe('commit preflight (purchase_stock_commit_preflight.dart)', () => {
  it('flags unlinked lines and unit mismatches', () => {
    const p = mk({ lines: [
      { id: '1', item_name: 'RICE', qty: '5', unit: 'bag', landing_cost: '1' },
      { id: '2', item_name: 'OIL', qty: '5', unit: 'bag', landing_cost: '1', catalog_item_id: 'c1' },
    ] })
    const issues = findPurchaseStockCommitIssues(p, [{ id: 'c1', name: 'OIL', default_unit: 'piece' }])
    expect(issues.map((i) => i.kind)).toEqual(['missingCatalogLink', 'needsUnitSetup'])
    expect(deriveTradeUnitType('BGS')).toBe('bag')
    expect(catalogStockUnit({ default_unit: 'piece', name: 'TEA 400GM BOX' }, p.lines[1]!)).toBe('box')
  })
})
