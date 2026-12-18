import { beforeEach, describe, expect, it } from 'vitest'
import {
  CM_FLAT_INVOICE, CM_PERCENT, applyBrokerDealDefaults, applySupplierSelection, classifyUnit, clearLocalDraft, draftFromServer, draftToBody,
  initialDraft, lineFromMap, lineToMap, loadLocalDraft, localWipDraft, saveLocalDraft, saveValidation, setCommissionMode, setCommissionText,
  stepBlockReasons, type LineDraft,
} from './purchaseDraft'

const bagLine: LineDraft = { catalogItemId: 'c1', itemName: 'SUGAR 50KG', qty: 10, unit: 'bag', landingCost: 2750, kgPerUnit: 50, landingCostPerKg: 55 }

describe('purchaseDraft', () => {
  beforeEach(() => localStorage.clear())

  it('line map round-trips the weight economics fields', () => {
    const m = lineToMap(bagLine)
    expect(m).toMatchObject({ qty: '10.000', unit: 'bag', landing_cost: '2750.00', kg_per_unit: '50.000', landing_cost_per_kg: '55.00', catalog_item_id: 'c1' })
    const back = lineFromMap(m)
    expect(back).toMatchObject({ qty: 10, landingCost: 2750, kgPerUnit: 50, landingCostPerKg: 55 })
  })

  it('draftToBody sends terms, narration and force_duplicate', () => {
    const d = { ...applySupplierSelection(initialDraft(), 's1', 'Ravi'), paymentDays: 7, headerDiscountPercent: 2, invoiceNumber: ' INV-9 ', lines: [bagLine] }
    const b = draftToBody(d, true)
    expect(b).toMatchObject({ supplier_id: 's1', payment_days: 7, discount: '2.00', invoice_number: 'INV-9', force_duplicate: true, status: 'confirmed', commission_mode: CM_PERCENT })
    expect(b).not.toHaveProperty('broker_id')
  })

  it('broker deal defaults map percent and flat commission', () => {
    const d0 = applySupplierSelection(initialDraft(), 's1', 'Ravi')
    const pct = applyBrokerDealDefaults(d0, { commission_type: 'percent', commission_value: '1.5', default_payment_days: 30, freight_type: 'included' })
    expect(pct).toMatchObject({ commissionMode: CM_PERCENT, commissionPercent: 1.5, paymentDays: 30, freightType: 'included' })
    const flat = applyBrokerDealDefaults(d0, { commission_type: 'flat', commission_value: '500' })
    expect(flat).toMatchObject({ commissionMode: CM_FLAT_INVOICE, commissionMoney: 500 })
    const switched = setCommissionText(setCommissionMode(flat, CM_PERCENT), '2')
    expect(switched).toMatchObject({ commissionMode: CM_PERCENT, commissionPercent: 2 })
  })

  it('step and save validation block in Dart order', () => {
    expect(stepBlockReasons(initialDraft()).from0).toBe('Select a supplier to continue.')
    const d = applySupplierSelection(initialDraft(), 's1', 'Ravi')
    expect(stepBlockReasons(d).from2).toBe('Add at least one item to continue.')
    expect(saveValidation(d).errorMessage).toBe('Add at least one item.')
    const frac = { ...d, lines: [{ ...bagLine, qty: 2.5 }] }
    expect(saveValidation(frac).lineErrors.get(0)).toMatch(/whole number/)
    expect(saveValidation({ ...d, lines: [bagLine] }).lineErrors.size).toBe(0)
  })

  it('edit bootstrap parses the server purchase', () => {
    const d = draftFromServer({ id: 'p1', supplier_id: 's1', supplier_name: 'Ravi', purchase_date: '2026-03-05', payment_days: 3, commission_mode: 'flat_kg', commission_money: '2', lines: [lineToMap(bagLine)] })
    expect(d.purchaseDate.getFullYear()).toBe(2026)
    expect(d.purchaseDate.getMonth()).toBe(2)
    expect(d).toMatchObject({ supplierId: 's1', paymentDays: 3, commissionMode: 'flat_kg', commissionMoney: 2 })
    expect(d.lines[0]).toMatchObject({ qty: 10, unit: 'bag' })
  })

  it('local draft saves, lists as WIP and clears', () => {
    const d = { ...applySupplierSelection(initialDraft(), 's1', 'Ravi Traders'), lines: [bagLine] }
    saveLocalDraft('b1', d)
    expect(loadLocalDraft('b1')).toMatchObject({ supplierId: 's1', supplierName: 'Ravi Traders' })
    const wip = localWipDraft('b1')
    expect(wip?.titleLine).toBe('Ravi Traders')
    expect(wip?.subtitle).toMatch(/^Saved \w{3} \d+ · \d+:\d{2} (AM|PM)$/)
    clearLocalDraft('b1')
    expect(localWipDraft('b1')).toBeNull()
  })

  it('classifies bag weight from the item name', () => {
    expect(classifyUnit('SUGAR 50KG', 'bag')).toMatchObject({ type: 'weightBag', kgFromName: 50 })
    expect(classifyUnit('OIL TIN 15L', 'tin').type).not.toBe('weightBag')
  })
})
