import { describe, expect, it } from 'vitest'
import type { TradePurchase } from '@/features/purchase/domain/tradePurchase'
import { buildBrokerStatementPdf, buildSupplierStatementPdf, statementRange } from './statementPdf'

const line = (name: string, qty: number) => ({ itemName: name, qty, unit: 'bag', landingCost: 10 }) as never
const bill = (id: string, d: string, total: number, remaining: number): TradePurchase => ({
  id, humanId: `PUR-${id}`, purchaseDate: new Date(d), totalAmount: total, remaining, supplierName: 'Sup', brokerName: 'Bro', lines: [line('RICE 50KG', 2), line('SUGAR', 1)],
}) as never

describe('statement PDFs', () => {
  const ps = [bill('1', '2026-03-05', 1000, 400), bill('2', '2026-03-20', 500, 0)]
  it('range covers the first and last bill', () => {
    const r = statementRange(ps)
    expect(r.from.getDate()).toBe(5)
    expect(r.to.getDate()).toBe(20)
  })
  it('supplier statement is a PDF named after the supplier and month', () => {
    const { doc, filename } = buildSupplierStatementPdf(null, { name: 'Ravi Traders & Co' }, ps, new Date('2026-03-05'), new Date('2026-03-20'))
    expect(filename).toBe('harisree_statement_Ravi_Traders_Co_Mar2026.pdf')
    expect(String.fromCharCode(...new Uint8Array(doc.output('arraybuffer')).slice(0, 5))).toBe('%PDF-')
  })
  it('broker statement filename carries the date range', () => {
    const { filename } = buildBrokerStatementPdf(null, { name: 'Bro' }, ps, new Date('2026-03-05'), new Date('2026-03-20'))
    expect(filename).toBe('harisree_broker_Bro_20260305_20260320.pdf')
  })
})
