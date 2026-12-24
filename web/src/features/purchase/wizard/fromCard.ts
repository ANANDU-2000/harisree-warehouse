/** One purchase, two views: the page's draft and the form the voice fills. Voice adds to the page and never clears what only the page knows
 *  (line discount, freight on a line, delivered rate). Lines the voice has not finished stay with the voice until they are complete. */
import { commissionOf, draftOf, type Card, type Draft, type Terms } from '@/features/assistant/purchaseDraft'
import { CM_PERCENT, draftToBody, initialDraft, lineFromMap, lineToMap, normalizeCommissionMode, parseYmd, type LineDraft, type PurchaseDraft } from '../domain/purchaseDraft'

type DraftLine = Draft['lines'][number]
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const near = (a: number | null | undefined, b: number | null | undefined) => Math.abs((a ?? 0) - (b ?? 0)) < 0.006
const isBag = (u: string) => ['bag', 'sack'].includes(u.trim().toLowerCase())

export const hasContent = (d: PurchaseDraft) => !!d.supplierId || d.lines.length > 0

/** The finished parts of the voice's form, put on the page. */
export function toPage(card: Card, page: PurchaseDraft): PurchaseDraft {
  const t = card.terms
  const left = [...page.lines]
  const lines = card.lines.flatMap((l): LineDraft[] => {
    if (!l.wire) return []
    const i = left.findIndex((x) => x.catalogItemId === l.item.id)
    const old = i < 0 ? null : left.splice(i, 1)[0]!
    const said = lineFromMap(l.wire)
    if (!old) return [said]
    return [{ ...old, itemName: said.itemName, qty: said.qty, unit: said.unit, landingCost: said.landingCost, kgPerUnit: said.kgPerUnit, landingCostPerKg: said.landingCostPerKg, sellingPrice: said.sellingPrice, taxPercent: old.taxPercent ?? said.taxPercent, hsnCode: old.hsnCode ?? said.hsnCode }]
  })
  const money = t.commission_percent != null || t.commission_money != null
  const mode = money ? normalizeCommissionMode(t.commission_mode) : page.commissionMode
  return {
    ...page, lines,
    supplierId: card.supplier.id, supplierName: card.supplier.id ? card.supplier.name : null,
    brokerId: t.broker_id, brokerName: t.broker_id ? t.broker_name ?? 'Broker' : null, brokerIdFromSupplier: page.brokerId === t.broker_id ? page.brokerIdFromSupplier : null,
    purchaseDate: ymd(page.purchaseDate) === card.purchase_date ? page.purchaseDate : parseYmd(card.purchase_date) ?? page.purchaseDate,
    invoiceNumber: card.invoice_number, paymentDays: t.payment_days, headerDiscountPercent: t.discount || null,
    commissionMode: mode, commissionPercent: mode === CM_PERCENT ? t.commission_percent : null, commissionMoney: mode === CM_PERCENT ? null : t.commission_money,
    freightAmount: t.freight_amount || null, freightType: t.freight_type ?? page.freightType,
  }
}

const lineBack = (l: LineDraft): DraftLine => {
  const bag = isBag(l.unit)
  return {
    catalog_item_id: l.catalogItemId ?? undefined, item: l.catalogItemId ? undefined : l.itemName, qty: l.qty, unit: bag ? 'bag' : l.unit, rate: l.landingCost || null, rate_basis: bag ? 'per bag' : undefined,
    selling_rate: l.sellingPrice ?? undefined, selling_rate_basis: bag && l.sellingPrice != null ? 'per_bag' : undefined,
    same_rate: undefined, same_selling_rate: undefined, no_selling_rate: undefined, heard: undefined, ref: undefined, check: undefined,
  }
}
/** What is on the page now, as the form the voice works on. Unfinished lines and open questions come from its last form, in the same order. */
export function fromPage(page: PurchaseDraft, card: Card | null): Draft {
  const was = card ? draftOf(card) : null
  const left = [...page.lines]
  const lines: DraftLine[] = []
  card?.lines.forEach((l, i) => {
    if (!l.wire) { if (l.item.name || l.item.id || l.qty != null || l.rate != null) lines.push(was!.lines[i]!); return }
    const at = left.findIndex((x) => x.catalogItemId === l.item.id)
    if (at < 0) return // taken off the page by hand
    const now = left.splice(at, 1)[0]!, before = lineFromMap(l.wire)
    const same = now.unit === before.unit && near(now.qty, before.qty) && near(now.landingCost, before.landingCost) && near(now.sellingPrice, before.sellingPrice)
    lines.push(same ? was!.lines[i]! : { ...lineBack(now), no_selling_rate: (now.sellingPrice == null && l.no_selling_rate) || undefined })
  })
  lines.push(...left.map(lineBack))
  const value = page.commissionMode === CM_PERCENT ? page.commissionPercent : page.commissionMoney
  const terms: Partial<Terms> = {
    broker_id: page.brokerId, payment_days: page.paymentDays, discount: page.headerDiscountPercent, freight_amount: page.freightAmount, freight_type: page.freightAmount ? page.freightType : null,
    ...commissionOf(value || null, page.commissionMode),
  }
  const extras = !!(page.brokerId || value || page.paymentDays != null || page.headerDiscountPercent)
  return {
    supplier_id: page.supplierId ?? undefined, supplier: page.supplierId ? undefined : was?.supplier ?? '',
    lines, purchase_date: ymd(page.purchaseDate), invoice_number: page.invoiceNumber?.trim() || undefined,
    gst_inclusive: was?.gst_inclusive ?? false, confirm_date: was?.confirm_date ?? false,
    broker: page.brokerId ? undefined : was?.broker, terms, heard: was?.heard, request_id: was?.request_id ?? crypto.randomUUID().replaceAll('-', ''),
    ask_rates: true, extras_asked: was?.extras_asked || extras || undefined,
    commission_said: value ? undefined : was?.commission_said, discount_rupees: page.headerDiscountPercent ? undefined : was?.discount_rupees, tip: was?.tip, photo: was?.photo,
  }
}

const bill = (d: PurchaseDraft) => JSON.stringify(draftToBody({ ...d, lines: d.lines.map((l) => ({ ...lineFromMap(lineToMap(l)), hsnCode: null, itemCode: null, description: null, itemName: '', landingCostPerKg: null, freightType: l.freightValue ? l.freightType : null })) }))
/** The page holds something the voice does not know (a line discount, freight on a line): then only its own Save button may save it. */
export const voiceKnowsAll = (card: Card, page: PurchaseDraft) => bill(toPage(card, { ...initialDraft(), freightType: page.freightType, commissionMode: page.commissionMode })) === bill(page)
/** Lines the voice is still filling. */
export const unfinished = (card: Card | null) => (card?.lines ?? []).map((l, i) => ({ l, i })).filter(({ l }) => !l.wire && (l.item.name || l.item.id || l.qty != null || l.rate != null))
