import { describe, expect, it } from 'vitest'
import { breakdownTabFromQuery, buildBreakdown, inferBagCount, itemQtyLine, packQtyWithDbUnit, totalsLine } from './breakdown'

describe('home breakdown (home_breakdown_list_page.dart)', () => {
  it('labels', () => {
    expect(breakdownTabFromQuery('supplier')).toBe('supplier')
    expect(breakdownTabFromQuery(null)).toBe('category')
    expect(packQtyWithDbUnit(2, 'box')).toBe('2 BOXES')
    expect(packQtyWithDbUnit(1, 'Piece')).toBe('1 PIECE')
    expect(packQtyWithDbUnit(3, '—')).toBe('3 QTY')
    expect(inferBagCount('RICE 50KG', 500, 0)).toBe(10)
    expect(inferBagCount('RICE 50KG', 80, 0)).toBeNull()
    expect(itemQtyLine({ total_kg: 500 }, 'RICE 50KG')).toBe('10 BAGS • 500 KG')
    expect(itemQtyLine({ total_qty: 4, unit: 'tin' })).toBe('4 TINS')
    expect(totalsLine({ bags: 0, boxes: 0, tins: 0, kg: 0 })).toBe('0 KG')
  })

  it('rows: sort, filter, targets, header units from shell items', () => {
    const snap = {
      summary: { total_purchase: 33000 },
      unit_totals: { total_bags: 1, total_kg: 1 },
      categories: [
        { category_id: 'c1', category_name: 'Grain', total_purchase: 5000, total_qty: 2, units: { bags: 2 }, subtitle_supplier: 'A', subtitle_broker: '—' },
        { category_id: null, category_name: 'Misc', total_purchase: 9000, total_qty: 3, units: {}, items: [] },
        { category_id: 'c3', category_name: 'Zero', total_purchase: 0 },
      ],
      home_shell: {
        suppliers: [{ supplier_id: 's1', supplier_name: 'Small', total_purchase: 100, total_bags: 2 }, { supplier_id: 's2', supplier_name: 'Big', total_purchase: 900, total_kg: 50 }],
        items: [{ item_name: 'X 50KG', total_purchase: 5, total_bags: 3, total_kg: 150 }, { item_name: 'Y', catalog_item_id: 'i2', total_purchase: 9, total_kg: 2 }],
        subcategories: [{ type_name: '', category_name: 'Grain', total_purchase: 1 }],
      },
    }
    const cat = buildBreakdown(snap, 'category', '')
    expect(cat.rows.map((r) => [r.title, r.qtyLine, r.tail, r.target])).toEqual([['Misc', '3 QTY', '', '/catalog'], ['Grain', '2 BAGS', 'A', '/catalog/category/c1']])
    expect(cat.totals).toEqual({ bags: 1, boxes: 0, tins: 0, kg: 1 })
    const sup = buildBreakdown(snap, 'supplier', '')
    expect(sup.rows.map((r) => r.title)).toEqual(['Big', 'Small'])
    expect(sup.totals).toEqual({ bags: 3, boxes: 0, tins: 0, kg: 152 })
    expect(buildBreakdown(snap, 'supplier', '2 bags').rows.map((r) => r.target)).toEqual(['/supplier/s1'])
    expect(buildBreakdown(snap, 'items', '').rows.map((r) => r.target)).toEqual(['/catalog/item/i2/ledger', '/item-analytics/X%2050KG'])
    expect(buildBreakdown(snap, 'subcategory', '').rows[0]).toMatchObject({ title: 'Grain', target: '/catalog' })
  })
})
