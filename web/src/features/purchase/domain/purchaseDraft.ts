/**
 * Port of domain/purchase_draft.dart + state/purchase_draft_provider.dart (pure parts)
 * + core/utils/unit_classifier.dart + the wizard's local-draft persistence (offline_store / prefs).
 * Money is never computed here for display: totals come from POST /trade-purchases/preview-lines.
 */
export const CM_PERCENT = 'percent'
export const CM_FLAT_INVOICE = 'flat_invoice'
export const CM_FLAT_KG = 'flat_kg'
export const CM_FLAT_BAG = 'flat_bag'
export const CM_FLAT_BOX = 'flat_box'
export const CM_FLAT_TIN = 'flat_tin'
type Obj = Record<string, unknown>

export interface LineDraft {
  catalogItemId?: string | null
  itemName: string
  qty: number
  unit: string
  landingCost: number
  kgPerUnit?: number | null
  landingCostPerKg?: number | null
  sellingPrice?: number | null
  taxPercent?: number | null
  lineDiscountPercent?: number | null
  freightType?: string | null
  freightValue?: number | null
  deliveredRate?: number | null
  billtyRate?: number | null
  boxMode?: string | null
  itemsPerBox?: number | null
  weightPerItem?: number | null
  kgPerBox?: number | null
  weightPerTin?: number | null
  hsnCode?: string | null
  itemCode?: string | null
  description?: string | null
}

export interface PurchaseDraft {
  supplierId: string | null
  supplierName: string | null
  brokerId: string | null
  brokerName: string | null
  brokerIdFromSupplier: string | null
  purchaseDate: Date
  invoiceNumber: string | null
  paymentDays: number | null
  headerDiscountPercent: number | null
  commissionMode: string
  commissionPercent: number | null
  commissionMoney: number | null
  deliveredRate: number | null
  billtyRate: number | null
  freightAmount: number | null
  freightType: string
  lines: LineDraft[]
}

export const initialDraft = (): PurchaseDraft => ({
  supplierId: null, supplierName: null, brokerId: null, brokerName: null, brokerIdFromSupplier: null,
  purchaseDate: new Date(), invoiceNumber: null, paymentDays: null, headerDiscountPercent: null,
  commissionMode: CM_PERCENT, commissionPercent: null, commissionMoney: null,
  deliveredRate: null, billtyRate: null, freightAmount: null, freightType: 'separate', lines: [],
})

/* ---- numbers ---- */
export function parseDec(v: unknown): number | null {
  if (v == null) return null
  const s = String(v).trim().replaceAll(',', '')
  if (!s || !/^-?\d*\.?\d+$|^-?\d+\.?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}
const fixed = (n: number, scale: number) => n.toFixed(scale)
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export function parseYmd(s: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? '')
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null
}

/* ---- commission modes ---- */
export function normalizeCommissionMode(raw: string | null | undefined): string {
  const m = (raw ?? CM_PERCENT).trim().toLowerCase()
  return [CM_FLAT_INVOICE, CM_FLAT_KG, CM_FLAT_BAG, CM_FLAT_BOX, CM_FLAT_TIN].includes(m) ? m : CM_PERCENT
}
export function suggestedBrokerFigureMode(lines: LineDraft[]): string {
  if (!lines.length) return CM_FLAT_INVOICE
  let tin = 0, bag = 0, box = 0, kgLike = false
  for (const l of lines) {
    const u = l.unit.trim().toLowerCase()
    if (u === 'tin') tin += l.qty
    else if (u === 'bag' || u === 'sack') bag += l.qty
    else if (u === 'box') box += l.qty
    if (u.includes('kg') || ['kgs', 'kilogram', 'g', 'gram', 'quintal', 'qtl'].includes(u)) kgLike = true
  }
  if (tin >= bag + box && tin > 0) return CM_FLAT_TIN
  if (box > 0 && bag <= 0) return CM_FLAT_BOX
  if (bag > 0 && box <= 0) return CM_FLAT_BAG
  if (bag > 0 && box > 0) return CM_FLAT_INVOICE
  return kgLike ? CM_FLAT_KG : CM_FLAT_INVOICE
}
const qtyFmt = (n: number) => (Math.abs(n - Math.round(n)) < 1e-6 ? String(Math.round(n)) : String(Number(n.toFixed(3))))
export function brokerFigureBasisLineHint(lines: LineDraft[], mode: string): string | null {
  const m = normalizeCommissionMode(mode)
  const sum = (pred: (u: string) => boolean) => lines.reduce((s, l) => (pred(l.unit.trim().toLowerCase()) ? s + l.qty : s), 0)
  if (m === CM_FLAT_TIN) { const t = sum((u) => u === 'tin'); return t <= 0 ? 'No tin lines yet — add “tin” lines or pick another basis.' : `This bill: ${qtyFmt(t)} tin qty` }
  if (m === CM_FLAT_BAG) { const b = sum((u) => u === 'bag' || u === 'sack'); return b <= 0 ? 'No bag lines — add “bag” lines or use per kg / once per bill.' : `This bill: ${qtyFmt(b)} bag qty` }
  if (m === CM_FLAT_BOX) { const b = sum((u) => u === 'box'); return b <= 0 ? 'No box lines — add “box” lines or use per kg / once per bill.' : `This bill: ${qtyFmt(b)} box qty` }
  if (m === CM_FLAT_KG) return 'Uses total kg from line weights (items + qty).'
  return null
}
export const BROKER_FIGURE_OPTIONS: [string, string][] = [
  [CM_FLAT_INVOICE, 'Once / bill'], [CM_FLAT_KG, 'Per kg (total kg)'], [CM_FLAT_BAG, 'Per bag'], [CM_FLAT_BOX, 'Per box'], [CM_FLAT_TIN, 'Per tin'],
]
export function clampFigureMode(current: string, lines: LineDraft[]): string {
  const allowed = new Set(BROKER_FIGURE_OPTIONS.map((o) => o[0]))
  const c = normalizeCommissionMode(current)
  if (allowed.has(c)) return c
  const s = suggestedBrokerFigureMode(lines)
  return allowed.has(s) ? s : BROKER_FIGURE_OPTIONS[0]![0]
}
export function withCommissionHeader(d: PurchaseDraft, mode: string, percent: number | null, money: number | null): PurchaseDraft {
  const m = normalizeCommissionMode(mode)
  return { ...d, commissionMode: m, commissionPercent: m === CM_PERCENT ? percent : null, commissionMoney: m === CM_PERCENT ? null : money }
}

/* ---- line wire map (toLineMap / fromLineMap) ---- */
export function lineToMap(l: LineDraft): Obj {
  const m: Obj = { item_name: l.itemName, qty: fixed(l.qty, 3), unit: l.unit, purchase_rate: fixed(l.landingCost, 2), landing_cost: fixed(l.landingCost, 2) }
  if (l.catalogItemId) m.catalog_item_id = l.catalogItemId
  if (l.kgPerUnit != null) { m.weight_per_unit = fixed(l.kgPerUnit, 3); m.kg_per_unit = fixed(l.kgPerUnit, 3) }
  if (l.landingCostPerKg != null) m.landing_cost_per_kg = fixed(l.landingCostPerKg, 2)
  if (l.sellingPrice != null) { m.selling_rate = fixed(l.sellingPrice, 2); m.selling_cost = fixed(l.sellingPrice, 2) }
  if (l.freightType === 'included' || l.freightType === 'separate') m.freight_type = l.freightType
  if (l.freightValue != null) m.freight_value = fixed(l.freightValue, 2)
  if (l.deliveredRate != null) m.delivered_rate = fixed(l.deliveredRate, 2)
  if (l.billtyRate != null) m.billty_rate = fixed(l.billtyRate, 2)
  if (l.boxMode?.trim()) m.box_mode = l.boxMode
  if (l.itemsPerBox != null) m.items_per_box = fixed(l.itemsPerBox, 3)
  if (l.weightPerItem != null) m.weight_per_item = fixed(l.weightPerItem, 3)
  if (l.kgPerBox != null) m.kg_per_box = fixed(l.kgPerBox, 3)
  if (l.weightPerTin != null) m.weight_per_tin = fixed(l.weightPerTin, 3)
  if (l.taxPercent != null) m.tax_percent = fixed(l.taxPercent, 2)
  if (l.lineDiscountPercent != null) m.discount = fixed(l.lineDiscountPercent, 2)
  if (l.hsnCode?.trim()) m.hsn_code = l.hsnCode.trim()
  if (l.itemCode?.trim()) m.item_code = l.itemCode.trim()
  if (l.description?.trim()) m.description = l.description.trim()
  return m
}
export function lineFromMap(e: Obj): LineDraft {
  const s = (k: string) => { const v = e[k]; return v == null ? '' : String(v).trim() }
  return {
    catalogItemId: e.catalog_item_id == null ? null : String(e.catalog_item_id),
    itemName: e.item_name == null ? '' : String(e.item_name),
    qty: parseDec(e.qty) ?? 0,
    unit: e.unit == null ? 'kg' : String(e.unit),
    landingCost: parseDec(e.purchase_rate ?? e.landing_cost) ?? 0,
    kgPerUnit: parseDec(e.weight_per_unit ?? e.kg_per_unit),
    landingCostPerKg: parseDec(e.landing_cost_per_kg),
    sellingPrice: parseDec(e.selling_rate ?? e.selling_cost),
    taxPercent: parseDec(e.tax_percent),
    lineDiscountPercent: parseDec(e.discount),
    freightType: e.freight_type == null ? null : String(e.freight_type),
    freightValue: parseDec(e.freight_value ?? e.freight_amount),
    deliveredRate: parseDec(e.delivered_rate),
    billtyRate: parseDec(e.billty_rate),
    boxMode: e.box_mode == null ? null : String(e.box_mode),
    itemsPerBox: parseDec(e.items_per_box),
    weightPerItem: parseDec(e.weight_per_item),
    kgPerBox: parseDec(e.kg_per_box),
    weightPerTin: parseDec(e.weight_per_tin),
    hsnCode: s('hsn_code') || null,
    itemCode: s('item_code') || null,
    description: s('description') || null,
  }
}

/* ---- request bodies ---- */
export function draftToBody(d: PurchaseDraft, forceDuplicate = false): Obj {
  const body: Obj = { purchase_date: ymd(d.purchaseDate), status: 'confirmed', lines: d.lines.map(lineToMap), freight_type: d.freightType }
  if (forceDuplicate) body.force_duplicate = true
  if (d.supplierId) body.supplier_id = d.supplierId
  if (d.brokerId) body.broker_id = d.brokerId
  // Fix vs Dart: narration / ref is typed into the draft but was never sent; the API accepts it.
  if (d.invoiceNumber?.trim()) body.invoice_number = d.invoiceNumber.trim()
  if (d.paymentDays != null && d.paymentDays >= 0) body.payment_days = d.paymentDays
  if (d.headerDiscountPercent != null && d.headerDiscountPercent > 0) body.discount = fixed(d.headerDiscountPercent, 2)
  body.commission_mode = d.commissionMode
  if (d.commissionMode === CM_PERCENT) {
    if (d.commissionPercent != null && d.commissionPercent > 0) body.commission_percent = fixed(d.commissionPercent, 2)
  } else if (d.commissionMoney != null && d.commissionMoney > 0) body.commission_money = fixed(d.commissionMoney, 4)
  if (d.deliveredRate != null && d.deliveredRate >= 0) body.delivered_rate = fixed(d.deliveredRate, 2)
  if (d.billtyRate != null && d.billtyRate >= 0) body.billty_rate = fixed(d.billtyRate, 2)
  if (d.freightAmount != null && d.freightAmount > 0) body.freight_amount = fixed(d.freightAmount, 2)
  return body
}
export const draftToPreviewBody = (d: PurchaseDraft): Obj => ({ ...draftToBody(d), status: 'draft' })

/** _parseServerPurchaseMap */
export function draftFromServer(raw: Obj): PurchaseDraft {
  const ft = raw.freight_type === 'included' || raw.freight_type === 'separate' ? String(raw.freight_type) : 'separate'
  const mode = normalizeCommissionMode(raw.commission_mode == null ? null : String(raw.commission_mode))
  const str = (k: string) => (raw[k] == null ? null : String(raw[k]))
  return {
    supplierId: str('supplier_id'), supplierName: str('supplier_name'), brokerId: str('broker_id'), brokerName: str('broker_name'),
    brokerIdFromSupplier: str('broker_id'), purchaseDate: parseYmd(str('purchase_date')) ?? new Date(), invoiceNumber: str('invoice_number'),
    paymentDays: typeof raw.payment_days === 'number' ? Math.trunc(raw.payment_days) : null,
    headerDiscountPercent: parseDec(raw.discount), commissionMode: mode,
    commissionPercent: mode === CM_PERCENT ? parseDec(raw.commission_percent) : null,
    commissionMoney: mode !== CM_PERCENT ? parseDec(raw.commission_money) : null,
    deliveredRate: parseDec(raw.delivered_rate), billtyRate: parseDec(raw.billty_rate), freightAmount: parseDec(raw.freight_amount),
    freightType: ft, lines: Array.isArray(raw.lines) ? (raw.lines as Obj[]).map(lineFromMap) : [],
  }
}
export function tradePurchaseMapLooksValid(raw: Obj): boolean {
  if (!raw.id) return false
  if (raw.supplier_id) return true
  return Array.isArray(raw.lines) && raw.lines.length > 0
}

/* ---- notifier mutations (pure) ---- */
export function applySupplierSelection(d: PurchaseDraft, id: string, name: string): PurchaseDraft {
  return { ...d, supplierId: id, supplierName: name, brokerId: null, brokerName: null, brokerIdFromSupplier: null, paymentDays: null, headerDiscountPercent: null,
    commissionMode: CM_PERCENT, commissionPercent: null, commissionMoney: null, deliveredRate: null, billtyRate: null, freightAmount: null, freightType: 'separate' }
}
export const clearSupplier = (d: PurchaseDraft): PurchaseDraft => ({ ...applySupplierSelection(d, '', ''), supplierId: null, supplierName: null })
export function setBroker(d: PurchaseDraft, id: string | null, name: string | null): PurchaseDraft {
  if (!id) return { ...d, brokerId: null, brokerName: null, brokerIdFromSupplier: null }
  return { ...d, brokerId: id, brokerName: name, brokerIdFromSupplier: null }
}
export function applyBrokerDealDefaults(d: PurchaseDraft, raw: Obj): PurchaseDraft {
  const pay = typeof raw.default_payment_days === 'number' ? Math.trunc(raw.default_payment_days) : null
  const nn = (v: number | null) => (v != null && v < 0 ? null : v)
  const disc = nn(parseDec(raw.default_discount)), del = nn(parseDec(raw.default_delivered_rate)), bill = nn(parseDec(raw.default_billty_rate))
  let mode = CM_PERCENT, pct: number | null = null, money: number | null = null
  if ((raw.commission_type == null ? 'percent' : String(raw.commission_type)) === 'percent') pct = nn(parseDec(raw.commission_value))
  else { mode = CM_FLAT_INVOICE; money = nn(parseDec(raw.commission_value)) }
  const ft = raw.freight_type === 'included' || raw.freight_type === 'separate' ? String(raw.freight_type) : d.freightType
  return withCommissionHeader({ ...d, paymentDays: pay, headerDiscountPercent: disc, deliveredRate: del, billtyRate: bill, freightType: ft }, mode, pct, money)
}
export function setCommissionText(d: PurchaseDraft, t: string): PurchaseDraft {
  if (!t.trim()) return d.commissionMode === CM_PERCENT ? { ...d, commissionMode: CM_PERCENT, commissionPercent: null, commissionMoney: null } : { ...d, commissionMoney: null }
  const v = parseDec(t)
  return withCommissionHeader(d, d.commissionMode, d.commissionMode === CM_PERCENT ? v : d.commissionPercent, d.commissionMode !== CM_PERCENT ? v : d.commissionMoney)
}
export function setCommissionMode(d: PurchaseDraft, raw: string): PurchaseDraft {
  const m = normalizeCommissionMode(raw)
  if (m === d.commissionMode) return d
  return withCommissionHeader(d, m, m === CM_PERCENT ? d.commissionPercent : null, m !== CM_PERCENT ? d.commissionMoney : null)
}

/* ---- validation (purchaseLineSaveBlockReason / providers) ---- */
const isBag = (u: string) => ['bag', 'sack'].includes(u.trim().toLowerCase())
const isPiece = (u: string) => ['piece', 'pcs', 'pieces'].includes(u.trim().toLowerCase())
export function lineSaveBlockReason(l: LineDraft): string | null {
  if (!l.catalogItemId?.trim()) return 'Pick the item from the list (free-typed items cannot be saved).'
  if (!l.itemName.trim()) return 'Item name is required.'
  if (!l.unit.trim()) return 'Unit is required.'
  if (l.qty <= 0) return 'Quantity must be greater than 0.'
  const u = l.unit.trim().toLowerCase()
  const box = u === 'box', tin = u === 'tin', bag = isBag(u), piece = isPiece(u)
  if ((bag || box || tin || piece) && Math.abs(l.qty - Math.round(l.qty)) > 1e-6) return `Use a whole number quantity for ${l.unit.trim()} lines (no decimals).`
  if (box || tin || piece) return l.landingCost <= 0 ? 'Purchase rate must be greater than 0.' : null
  if (l.kgPerUnit != null || l.landingCostPerKg != null || bag) {
    if (l.kgPerUnit == null || l.kgPerUnit <= 0) return bag ? 'kg per bag required for bag items' : 'Kg per unit must be greater than 0.'
    if (l.landingCostPerKg == null || l.landingCostPerKg <= 0) return 'Per-kg cost must be greater than 0.'
  } else if (l.landingCost <= 0) return 'Landing cost must be greater than 0.'
  if ((l.taxPercent ?? 0) > 0 && !l.hsnCode?.trim()) return 'HSN code is required for taxed items (tax% > 0).'
  return null
}
export interface SaveValidation { errorMessage?: string; lineErrors: Map<number, string> }
export function saveValidation(d: PurchaseDraft): SaveValidation {
  if (!d.supplierId) return { errorMessage: 'Select a supplier.', lineErrors: new Map() }
  if (!d.lines.length) return { errorMessage: 'Add at least one item.', lineErrors: new Map() }
  const lineErrors = new Map<number, string>()
  d.lines.forEach((l, i) => { const r = lineSaveBlockReason(l); if (r) lineErrors.set(i, r) })
  return { lineErrors }
}
export function termsStepValidation(d: PurchaseDraft): string | null {
  if (!d.supplierId || !d.brokerId?.trim()) return null
  if (d.commissionMode === CM_PERCENT) return d.commissionPercent != null && d.commissionPercent > 100 ? 'Broker commission % cannot exceed 100.' : null
  return d.commissionMoney != null && d.commissionMoney < 0 ? 'Broker commission amount cannot be negative.' : null
}
export function stepBlockReasons(d: PurchaseDraft): { from0: string | null; from1: string | null; from2: string | null } {
  const from0 = d.supplierId?.trim() ? null : 'Select a supplier to continue.'
  const from1 = from0 ?? termsStepValidation(d)
  let from2 = from1
  if (!from2) {
    if (!d.lines.length) from2 = 'Add at least one item to continue.'
    else for (let i = 0; i < d.lines.length; i++) { const r = lineSaveBlockReason(d.lines[i]!); if (r) { from2 = `Item ${i + 1}: ${r}`; break } }
  }
  return { from0, from1, from2 }
}
/** _formatTradeValidateErrors */
export function formatTradeValidateErrors(val: Obj): string {
  const errs = val.errors
  if (!Array.isArray(errs) || !errs.length) return 'Purchase did not pass server validation.'
  const parts: string[] = []
  for (const e of errs.slice(0, 8)) {
    if (e && typeof e === 'object') {
      const o = e as Obj
      const loc = o.loc
      const hint = Array.isArray(loc) && loc.length >= 3 && typeof loc[2] === 'number' ? `Line ${loc[2] + 1}: ` : ''
      const m = String(o.message ?? o.detail ?? o.msg ?? '').trim()
      if (m) parts.push(`${hint}${m}`)
    } else if (e != null && String(e).trim()) parts.push(String(e).trim())
  }
  return parts.length ? parts.join('; ') : 'Purchase did not pass server validation.'
}

/* ---- unit_classifier.dart ---- */
export type UnitType = 'weightBag' | 'singlePack' | 'multiPackBox'
export interface UnitClassification { type: UnitType; kgFromName: number | null }
export function kgFromName(name: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*KG/i.exec(name)
  const n = m ? Number(m[1]) : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}
export function classifyUnit(itemName: string, lineUnit?: string | null, catalogDefaultUnit?: string | null, catalogDefaultKgPerBag?: number | null): UnitClassification {
  const line = lineUnit?.trim() ?? '', cat = catalogDefaultUnit?.trim() ?? ''
  const effU = (line || cat).toUpperCase()
  if (effU === 'KG') return { type: 'singlePack', kgFromName: null }
  const kg = kgFromName(itemName)
  const up = itemName.toUpperCase()
  if (kg != null && (up.includes('BAG') || cat.toUpperCase() === 'BAG' || effU === 'BAG' || effU === 'SACK')) return { type: 'weightBag', kgFromName: kg }
  if (up.includes('BOX') || up.includes('CTN') || up.includes('CARTON') || up.includes('TIN')) return { type: 'singlePack', kgFromName: kg }
  if (['PCS', 'PIECE', 'PIECES'].includes(effU)) return { type: 'singlePack', kgFromName: kg }
  if ((effU === 'BAG' || effU === 'SACK') && catalogDefaultKgPerBag != null && catalogDefaultKgPerBag > 0) return { type: 'weightBag', kgFromName: kg }
  return { type: 'singlePack', kgFromName: kg }
}

/* ---- local draft persistence (draft_trade_purchase_v1_<bid>, 24h) ---- */
const DRAFT_KEY = 'draft_trade_purchase_v1'
export const draftStorageKey = (bid: string) => `${DRAFT_KEY}_${bid}`
export function draftToPrefsMap(d: PurchaseDraft): Obj {
  return {
    supplierId: d.supplierId, supplierName: d.supplierName, brokerId: d.brokerId, brokerName: d.brokerName, brokerIdFromSupplier: d.brokerIdFromSupplier,
    purchaseDate: d.purchaseDate.toISOString(), invoice: d.invoiceNumber, paymentDays: d.paymentDays?.toString() ?? '',
    headerDisc: d.headerDiscountPercent?.toString() ?? '', commissionMode: d.commissionMode,
    commission: d.commissionMode === CM_PERCENT ? (d.commissionPercent?.toString() ?? '') : (d.commissionMoney?.toString() ?? ''),
    delivered: d.deliveredRate?.toString() ?? '', billty: d.billtyRate?.toString() ?? '', freight: d.freightAmount?.toString() ?? '',
    freightType: d.freightType, items: d.lines.map(lineToMap),
  }
}
export function draftFromPrefsMap(m: Obj): PurchaseDraft {
  const base = initialDraft()
  const pd = m.purchaseDate ? new Date(String(m.purchaseDate)) : null
  const mode = normalizeCommissionMode(m.commissionMode == null ? null : String(m.commissionMode))
  const str = (k: string) => (m[k] == null ? null : String(m[k]))
  const pay = Number.parseInt(String(m.paymentDays ?? ''), 10)
  return {
    ...base, supplierId: str('supplierId'), supplierName: str('supplierName'), brokerId: str('brokerId'), brokerName: str('brokerName'),
    brokerIdFromSupplier: str('brokerIdFromSupplier'), purchaseDate: pd && !Number.isNaN(pd.getTime()) ? pd : base.purchaseDate,
    invoiceNumber: str('invoice'), paymentDays: Number.isNaN(pay) ? null : pay, headerDiscountPercent: parseDec(m.headerDisc),
    commissionMode: mode, commissionPercent: mode === CM_PERCENT ? parseDec(m.commission) : null, commissionMoney: mode !== CM_PERCENT ? parseDec(m.commission) : null,
    deliveredRate: parseDec(m.delivered), billtyRate: parseDec(m.billty), freightAmount: parseDec(m.freight),
    freightType: m.freightType === 'included' || m.freightType === 'separate' ? String(m.freightType) : base.freightType,
    lines: Array.isArray(m.items) ? (m.items as Obj[]).map(lineFromMap) : [],
  }
}
function readRaw(bid: string): Obj | null {
  try {
    const raw = localStorage.getItem(draftStorageKey(bid))
    if (!raw) return null
    const o = JSON.parse(raw) as unknown
    if (!o || typeof o !== 'object') { localStorage.removeItem(draftStorageKey(bid)); return null }
    const at = new Date(String(((o as Obj).draftWizardMeta as Obj | undefined)?.savedAt ?? ''))
    if (!Number.isNaN(at.getTime()) && Date.now() - at.getTime() > 24 * 3600_000) { localStorage.removeItem(draftStorageKey(bid)); return null }
    return o as Obj
  } catch {
    return null
  }
}
export function saveLocalDraft(bid: string, d: PurchaseDraft) {
  try { localStorage.setItem(draftStorageKey(bid), JSON.stringify({ ...draftToPrefsMap(d), draftWizardMeta: { savedAt: new Date().toISOString() } })) } catch { /* quota */ }
}
export function loadLocalDraft(bid: string): PurchaseDraft | null {
  const o = readRaw(bid)
  if (!o) return null
  const rest = { ...o }
  delete rest.draftWizardMeta
  return draftFromPrefsMap(rest)
}
export const clearLocalDraft = (bid: string) => { try { localStorage.removeItem(draftStorageKey(bid)) } catch { /* ignore */ } }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const shortSavedAt = (d: Date) => {
  const h = d.getHours() % 12 || 12
  return `${MON[d.getMonth()]} ${d.getDate()} · ${h}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}
/** savedDraftLabel + purchaseLocalWipDraftForHistoryProvider */
export function localWipDraft(bid: string): { savedAt: Date; label: string; titleLine: string; subtitle: string } | null {
  const o = readRaw(bid)
  if (!o) return null
  const at = new Date(String((o.draftWizardMeta as Obj | undefined)?.savedAt ?? ''))
  if (Number.isNaN(at.getTime())) return null
  const items = o.items ?? o.lines
  const hasLines = Array.isArray(items) && items.length > 0
  const hasSupplier = String(o.supplierId ?? o.supplier_id ?? '').trim() !== ''
  if (!hasLines && !hasSupplier) return null
  const sup = String(o.supplierName ?? o.supplier_name ?? '').trim()
  return { savedAt: at, label: shortSavedAt(at), titleLine: sup || (hasLines ? 'Items in progress' : 'Purchase in progress'), subtitle: `Saved ${shortSavedAt(at)}` }
}
