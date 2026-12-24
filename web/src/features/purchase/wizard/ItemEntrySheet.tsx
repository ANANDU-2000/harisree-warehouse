/**
 * Port of presentation/widgets/purchase_item_entry_sheet.dart (fullPage, advanced inventory off).
 * Line money preview comes from POST /trade-purchases/preview-lines (server SSOT).
 */
import { clsx } from 'clsx'
import { ChevronDown, ChevronUp } from '@/ui/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useBusinessId } from '@/auth/session'
import { Button, Input, Select, Sheet, formatDate, formatMoney } from '@/ui'
import { LastTime, rateWord } from '@/features/learning/LastTime'
import { useItemMemory, useTypeMemory } from '@/features/learning/learning'
import type { Row } from '../api'
import { classifyUnit, draftToPreviewBody, initialDraft, kgFromName, parseDec, type LineDraft } from '../domain/purchaseDraft'
import { getCatalogItem, lastTradePurchaseDefaults, previewTradePurchaseLines } from '../wizardApi'
import { SearchPick, type PickItem } from './SearchPick'

type TaxMode = 'exclusive' | 'inclusive' | 'none'
const TAX_PREF_KEY = 'purchase_line_tax_mode'
const num = (v: unknown) => parseDec(v)
const showWarning = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
const fmtQty = (n: number) => (Math.abs(n - Math.round(n)) < 1e-9 ? String(Math.round(n)) : String(Number(n.toFixed(3))))
const fmtMoney = (n: number) => n.toFixed(2)
const isBagU = (u: string) => ['bag', 'sack'].includes(u.trim().toLowerCase())
const UNIT_BASE = ['kg', 'bag', 'box', 'tin']
const STEP = 'h-17 w-12 shrink-0 rounded-xl border border-field-border bg-white text-2xl font-semibold text-link active:bg-surface2 disabled:text-disabled'
const seg = (on: boolean) => clsx('min-h-11 flex-1 rounded-lg px-2 text-base whitespace-nowrap font-semibold transition', on ? 'bg-white text-primary shadow-sm' : 'text-body')
const cap = (u: string) => u.charAt(0).toUpperCase() + u.slice(1)
const plural = (n: number, u: string) => (n === 1 || !['bag', 'sack', 'box', 'tin'].includes(u.toLowerCase()) ? u : u.toLowerCase() === 'box' ? 'boxes' : `${u}s`)
/** People quote prices per bag or per kg; remember which one this device used last. */
const BASIS_KEY = 'purchase_rate_basis'
const prefersPerKg = () => { try { return localStorage.getItem(BASIS_KEY) !== 'bag' } catch { return true } }

/* PurchaseSmartDefaults (device prefs) */
const SD = {
  saveRate: (id: string, r: number) => { try { localStorage.setItem(`purchase_last_rate_${id}`, String(r)) } catch { /* */ } },
  loadRate: (id: string) => num(localStorage.getItem(`purchase_last_rate_${id}`)),
  recordQty: (id: string, q: number) => {
    try {
      const k = `purchase_qty_hist_${id}`
      const next = [...(JSON.parse(localStorage.getItem(k) ?? '[]') as string[]), q.toFixed(4)].slice(-8)
      localStorage.setItem(k, JSON.stringify(next))
    } catch { /* */ }
  },
  suggestQty: (id: string) => {
    try {
      const h = (JSON.parse(localStorage.getItem(`purchase_qty_hist_${id}`) ?? '[]') as string[]).map(Number).filter((v) => v > 0)
      return h.length ? Math.max(1, Math.round(h.reduce((a, b) => a + b, 0) / h.length)) : null
    } catch { return null }
  },
}
const catalogKpb = (row: Row | null | undefined) => {
  if (!row) return null
  for (const k of ['default_kg_per_bag', 'kg_per_bag', 'kg_per_unit']) { const v = num(row[k]); if (v != null && v > 0) return v }
  return null
}
/** purchase_line_unit_guard.dart */
function unitGuard(row: Row | null | undefined, lineUnit: string): string | null {
  if (!row) return null
  const du = String(row.default_unit ?? row.stock_unit ?? '').trim().toLowerCase()
  const pkg = String(row.package_type ?? '').toUpperCase()
  const hasW = catalogKpb(row) != null
  const lu = lineUnit.trim().toLowerCase()
  if (pkg.includes('RETAIL') || (du === 'piece' && hasW)) return lu === 'bag' || lu === 'sack' ? 'This item uses PIECE tracking (retail packet). Use piece or kg, not bag.' : null
  if (du === 'bag' || pkg.includes('SACK')) return ['piece', 'pcs', 'packet', 'pkt'].includes(lu) ? 'This item uses BAG tracking only. Use bag or kg.' : null
  if (du === 'kg' || pkg.includes('LOOSE')) return ['bag', 'sack', 'piece', 'pcs'].includes(lu) ? 'This item is loose KG. Enter quantity in kg only.' : null
  if (du === 'box') return lu !== 'box' && lu ? 'This item uses BOX tracking only.' : null
  if (du === 'tin') return lu !== 'tin' && lu !== 'kg' && lu ? 'This item uses TIN tracking only.' : null
  return null
}
function misconfiguredLooseKg(row: Row | null | undefined): boolean {
  if (!row) return false
  if (String(row.default_unit ?? row.stock_unit ?? '').trim().toLowerCase() !== 'kg') return false
  if (catalogKpb(row) != null) return true
  const k = kgFromName(String(row.name ?? ''))
  return k != null && [25, 30, 40, 45, 50, 55].includes(Math.round(k))
}
/** _wireUnitFromClassification / _lineUnitForCatalog */
function wireUnitFor(row: Row | null, name: string): string {
  const c = classifyUnit(name, '', row ? String(row.default_unit ?? '') : null, catalogKpb(row))
  const pref = String(row?.default_purchase_unit ?? row?.default_unit ?? '').trim().toLowerCase()
  const kpb = num(row?.default_kg_per_bag)
  if (kpb != null && kpb > 0 && ['bag', 'sack'].includes(String(row?.default_unit ?? '').toLowerCase()) && (!row?.default_purchase_unit || pref === 'kg')) return 'bag'
  if (['bag', 'sack', 'box', 'tin', 'kg'].includes(pref)) return pref === 'sack' ? 'bag' : pref
  const up = name.toUpperCase()
  if (c.type === 'weightBag') return 'bag'
  if (c.type === 'multiPackBox') return 'box'
  if (up.includes('TIN')) return 'tin'
  if (up.includes('BOX') || up.includes('CTN') || up.includes('CARTON')) return 'box'
  if (['piece', 'pcs', 'pieces'].includes(pref)) {
    if (up.includes('CAN') || up.includes('JAR') || /\d+\s*(GM|GRAMS?|ML|LTR|LITERS?)\b/i.test(up)) return 'tin'
    return pref
  }
  return pref || 'kg'
}
function catalogSubtitle(row: Row): string | undefined {
  const parts: string[] = []
  const unit = String(row.default_unit ?? '').trim()
  const stock = num(row.in_hand ?? row.current_stock)
  if (stock != null) parts.push(`Stock now ${fmtQty(stock)} ${unit}`.trim())
  const lpp = num(row.last_purchase_price)
  if (lpp != null && lpp > 0) parts.push(`Last price ${formatMoney(lpp)}${unit ? ` per ${unit}` : ''}`)
  return parts.length ? parts.join(' · ') : undefined
}

interface Props {
  open: boolean
  catalog: Row[]
  initial: LineDraft | null
  isEdit: boolean
  supplierId: string | null
  brokerId: string | null
  priorityIds: string[]
  onCommit: (line: LineDraft, close: boolean) => void
  onClose: () => void
  onDefaultsResolved?: (d: Row) => void
}

export function ItemEntrySheet(props: Props) {
  // Remount per open so every field starts from `initial` (Dart builds a fresh sheet each time).
  if (!props.open) return null
  return <ItemEntryForm {...props} />
}

function ItemEntryForm({ open, catalog, initial, isEdit, supplierId, brokerId, priorityIds, onCommit, onClose, onDefaultsResolved }: Props) {
  const bid = useBusinessId()
  const savedTax = (() => { try { return localStorage.getItem(TAX_PREF_KEY) as TaxMode | null } catch { return null } })()
  const init = initial
  const kpu0 = init?.kgPerUnit != null && init.kgPerUnit > 0 ? init.kgPerUnit : null
  const [itemText, setItemText] = useState(init?.itemName ?? '')
  const [catalogId, setCatalogId] = useState<string | null>(init?.catalogItemId ?? null)
  const [fresh, setFresh] = useState<Record<string, Row>>({})
  const [unit, setUnit] = useState(init?.unit ?? 'kg')
  const [qty, setQty] = useState(init ? fmtQty(init.qty) : '1')
  const [qtyMode, setQtyMode] = useState<'bags' | 'kg'>('bags')
  const [kgPerUnit, setKgPerUnit] = useState<number | null>(kpu0)
  const [kgPerBag, setKgPerBag] = useState(kpu0 ? fmtQty(kpu0) : '')
  // A per-kg price that does not multiply back to the saved bag price would change the bill, so open that one per bag.
  const perKg0 = init && kpu0 ? Number((init.landingCostPerKg && init.landingCostPerKg > 0 ? init.landingCostPerKg : init.landingCost / kpu0).toFixed(2)) : null
  const basis0 = prefersPerKg() && (perKg0 == null || !init || init.landingCost <= 0 || Math.abs(perKg0 * kpu0! - init.landingCost) < 0.005)
  const [rateFieldsPerKg, setRateFieldsPerKg] = useState(basis0)
  const [landing, setLanding] = useState(() => {
    if (!init) return ''
    if (kpu0 && basis0) return init.landingCostPerKg && init.landingCostPerKg > 0 ? init.landingCostPerKg.toFixed(2) : init.landingCost > 0 ? (init.landingCost / kpu0).toFixed(2) : ''
    return init.landingCost > 0 ? init.landingCost.toFixed(2) : ''
  })
  const [selling, setSelling] = useState(() => {
    const s = init?.sellingPrice
    if (s == null || s <= 0) return ''
    return kpu0 && basis0 ? (s / kpu0).toFixed(2) : s.toFixed(2)
  })
  const [taxMode, setTaxMode] = useState<TaxMode>(init ? ((init.taxPercent ?? 0) > 0 ? 'exclusive' : 'none') : savedTax ?? 'exclusive')
  const [tax, setTax] = useState(init?.taxPercent && init.taxPercent > 0 ? String(init.taxPercent) : '')
  const [disc, setDisc] = useState(init?.lineDiscountPercent && init.lineDiscountPercent > 0 ? String(init.lineDiscountPercent) : '')
  const [freightType, setFreightType] = useState(init?.freightType === 'included' ? 'included' : 'separate')
  const [freight, setFreight] = useState(init?.freightValue != null ? String(init.freightValue) : '')
  const [delivered, setDelivered] = useState(init?.deliveredRate != null ? String(init.deliveredRate) : '')
  const [billty, setBillty] = useState(init?.billtyRate != null ? String(init.billtyRate) : '')
  const [notes, setNotes] = useState(init?.description ?? '')
  const [hsn, setHsn] = useState<string | null>(init?.hsnCode ?? null)
  const [itemCode, setItemCode] = useState<string | null>(init?.itemCode ?? null)
  const [more, setMore] = useState(false)
  const [autofillHint, setAutofillHint] = useState<string | null>(null)
  const [err, setErr] = useState<Record<string, string | null>>({})
  const [preview, setPreview] = useState<Row | null>(null)
  const [bagPrompt, setBagPrompt] = useState<{ name: string; id: string } | null>(null)
  const pickSeq = useRef(0)
  const baseline = useRef('')

  const rowById = (id: string | null) => (id ? fresh[id] ?? catalog.find((r) => String(r.id) === id) ?? null : null)
  const row = rowById(catalogId)
  const clf = classifyUnit(itemText.trim(), unit, row ? String(row.default_unit ?? '') : null, catalogKpb(row))
  const kgPer = (): number | null => {
    if (kgPerUnit != null && kgPerUnit > 0) return kgPerUnit
    if (!isBagU(unit)) return null
    const f = num(kgPerBag)
    if (f != null && f > 0) return f
    return clf.kgFromName
  }
  const k = kgPer()
  const typeId = row?.type_id ? String(row.type_id) : null
  const memory = useItemMemory(bid, catalogId, supplierId, brokerId).data
  const group = useTypeMemory(bid, typeId, !!memory && !memory.last).data
  const ratesPerKg = clf.type === 'weightBag' && k != null && k > 0
  const rawQty = num(qty) ?? 0
  const qtyVal = rawQty <= 0 ? 0 : qtyMode === 'kg' && isBagU(unit) && k ? rawQty / k : rawQty
  const landingPerKg = () => { const r = num(landing); return r == null ? null : !ratesPerKg || rateFieldsPerKg || !k ? r : r / k }
  const sellingPerKg = () => { const r = num(selling); return r == null ? null : !ratesPerKg || rateFieldsPerKg || !k ? r : r / k }
  const unitChoices = useMemo(() => {
    const out = new Set<string>()
    const du = String(row?.default_unit ?? '').trim().toLowerCase()
    if (du === 'bag' || du === 'sack') ['bag', 'kg'].forEach((u) => out.add(u))
    else if (du === 'box') ['box', 'kg'].forEach((u) => out.add(u))
    else if (du === 'tin') ['tin', 'kg'].forEach((u) => out.add(u))
    else if (du === 'kg') ['kg', 'bag'].forEach((u) => out.add(u))
    if (clf.type === 'weightBag') ['bag', 'kg'].forEach((u) => out.add(u))
    else if (clf.type === 'multiPackBox') ['box', 'kg'].forEach((u) => out.add(u))
    if (!out.size) UNIT_BASE.forEach((u) => out.add(u))
    const cur = unit.trim().toLowerCase()
    if (cur && cur !== 'unit') out.add(cur === 'qtl' ? 'quintal' : cur)
    return [...UNIT_BASE.filter((u) => out.has(u)), ...[...out].filter((u) => !UNIT_BASE.includes(u))]
  }, [row, clf.type, unit])

  /** _validateAndBuildLine without side effects, used for preview + commit. */
  const buildLine = (): LineDraft => {
    const rate = ratesPerKg ? (landingPerKg() ?? 0) : (num(landing) ?? 0)
    const unitLow = unit.trim().toLowerCase()
    const taxed = taxMode === 'none' ? 0 : (num(tax) ?? 0) > 0 ? num(tax) : (num(row?.tax_percent) ?? 0) > 0 ? num(row?.tax_percent) : null
    const sellIn = selling.trim() ? (sellingPerKg() ?? num(selling) ?? 0) : null
    const line: LineDraft = {
      catalogItemId: catalogId, itemName: itemText.trim(), qty: qtyVal, unit: unit.trim(),
      landingCost: ratesPerKg ? (k ?? 0) * rate : rate,
      kgPerUnit: ratesPerKg ? k : null, landingCostPerKg: ratesPerKg ? rate : null,
      sellingPrice: sellIn == null ? null : ratesPerKg ? sellIn * (k ?? 0) : sellIn,
      taxPercent: taxed, lineDiscountPercent: (num(disc) ?? 0) > 0 ? num(disc) : null,
      freightType, freightValue: num(freight), deliveredRate: num(delivered), billtyRate: num(billty),
      hsnCode: hsn?.trim() || null, itemCode: itemCode?.trim() || null, description: notes.trim() || null,
    }
    if (unitLow === 'box' || unitLow === 'tin') line.kgPerUnit = null
    return line
  }

  // Live line preview (server) — debounced like tradePurchasePreviewProvider.
  const previewKey = JSON.stringify(buildLine())
  useEffect(() => {
    const l = buildLine()
    if (!open || !supplierId || l.qty <= 0 || l.landingCost <= 0) { setPreview(null); return }
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      const d = { ...initialDraft(), supplierId, lines: [l] }
      previewTradePurchaseLines(bid, draftToPreviewBody(d), ctrl.signal).then(setPreview).catch(() => setPreview(null))
    }, 380)
    return () => { clearTimeout(t); ctrl.abort() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, open, supplierId, bid])
  useEffect(() => { baseline.current = previewKey }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const applyFlat = (r: Row) => {
    setKgPerUnit(null); setKgPerBag('')
    const lp = num(r.default_landing_cost)
    setLanding(lp != null && lp > 0 ? fmtMoney(lp) : '')
    const sc = num(r.default_selling_cost)
    setSelling(sc != null ? fmtMoney(sc) : '')
  }
  /** Bag prices into the two boxes, in the unit this device prefers. */
  const fillBagRates = (buy: number | null, sell: number | null, kg: number) => {
    const perKg = prefersPerKg() && (buy == null || Math.abs(Number((buy / kg).toFixed(2)) * kg - buy) < 0.005)
    setRateFieldsPerKg(perKg)
    if (buy != null && buy > 0) setLanding(fmtMoney(perKg ? buy / kg : buy))
    if (sell != null && sell >= 0) setSelling(fmtMoney(perKg ? sell / kg : sell))
  }
  const applyBagKg = (r: Row, kg: number) => {
    setKgPerUnit(kg); setKgPerBag(fmtQty(kg)); setLanding(''); setSelling('')
    fillBagRates(num(r.default_landing_cost), num(r.default_selling_cost), kg)
  }
  /** _applyLastDefaults */
  const applyLastDefaults = (d: Row, wire: string, kNow: number | null, name: string, picked: Row | null) => {
    const src = d.source == null ? null : String(d.source)
    if (!src || src === 'none') return
    onDefaultsResolved?.(d)
    let u = wire
    if (d.unit && String(d.unit).trim()) { u = String(d.unit).trim(); setUnit(u) }
    let kEff = kNow
    const kp = num(d.weight_per_unit ?? d.kg_per_unit)
    if (kp != null && kp > 0 && !['box', 'tin'].includes(u.toLowerCase())) { setKgPerUnit(kp); setKgPerBag(fmtQty(kp)); kEff = kp }
    if (taxMode !== 'none') { const tp = num(d.tax_percent); if (tp != null && tp >= 0) setTax(tp > 0 ? tp.toFixed(2) : '') }
    if (d.freight_type === 'included' || d.freight_type === 'separate') setFreightType(String(d.freight_type))
    const fv = num(d.freight_value ?? d.freight_amount); if (fv != null && fv >= 0) setFreight(fmtMoney(fv))
    const dr = num(d.delivered_rate); if (dr != null && dr >= 0) setDelivered(fmtMoney(dr))
    const br = num(d.billty_rate); if (br != null && br >= 0) setBillty(fmtMoney(br))
    const pr = num(d.purchase_rate ?? d.landing_cost), sr = num(d.selling_rate ?? d.selling_cost)
    // `name` and `picked` come from the pick itself: state here is still the previous item, which once put a bag price in the kg box.
    const c2 = classifyUnit(name, u, picked ? String(picked.default_unit ?? '') : null, catalogKpb(picked))
    if (c2.type === 'weightBag' && kEff != null && kEff > 0) {
      fillBagRates(pr, sr, kEff)
    } else {
      if (pr != null && pr > 0) setLanding(fmtMoney(pr))
      if (sr != null && sr >= 0) setSelling(fmtMoney(sr))
    }
    const sup = String(d.supplier_name ?? '').trim()
    const date = String(d.purchase_date ?? '').trim().slice(0, 10)
    setAutofillHint(`Last price${pr != null && pr > 0 ? `: ${formatMoney(pr)} per ${u}` : ''}${sup ? `, ${sup}` : ''}${date ? `, ${formatDate(date)}` : ''}`)
  }
  const applySmartDefaults = (id: string, bagPriced: boolean) => {
    const r = SD.loadRate(id)
    setLanding((cur) => { if (r != null && r > 0 && !cur.trim() && !bagPriced) { setAutofillHint('Filled from your last entry on this device.'); return fmtMoney(r) } return cur })
    const q = SD.suggestQty(id)
    setQty((cur) => (!cur.trim() && q ? String(q) : cur))
  }

  /** _onCatalogPickAsync */
  const onPick = async (it: PickItem) => {
    const seq = ++pickSeq.current
    setCatalogId(it.id); setItemText(it.label); setErr((e) => ({ ...e, item: null })); setAutofillHint(null)
    let r = rowById(it.id)
    try {
      const f = await getCatalogItem(bid, it.id)
      if (f && Object.keys(f).length) { setFresh((m) => ({ ...m, [it.id]: f })); r = f }
    } catch { /* keep list row */ }
    if (seq !== pickSeq.current) return
    const name = String(r?.name ?? it.label).trim() || it.label
    const wire = wireUnitFor(r, name)
    setItemText(name); setUnit(wire); setQtyMode('bags')
    setHsn(r?.hsn_code ? String(r.hsn_code).trim() || null : null)
    setItemCode(r?.item_code ? String(r.item_code).trim() || null : null)
    const c = classifyUnit(name, '', r ? String(r.default_unit ?? '') : null, catalogKpb(r))
    let kNow: number | null = null
    if (r) {
      const kpb = num(r.default_kg_per_bag)
      if (c.type === 'weightBag' && (kpb ?? c.kgFromName)) { kNow = (kpb ?? c.kgFromName)!; applyBagKg(r, kNow) }
      else if (wire !== 'box' && wire !== 'tin' && kpb != null && kpb > 0) { kNow = kpb; applyBagKg(r, kpb) }
      else applyFlat(r)
      if (taxMode !== 'none') { const tp = num(r.tax_percent); setTax(tp != null && tp > 0 ? tp.toFixed(2) : '') }
    } else if (c.type === 'weightBag' && c.kgFromName) { kNow = c.kgFromName; setKgPerUnit(kNow); setKgPerBag(fmtQty(kNow)) }
    else { setKgPerUnit(null); setKgPerBag('') }
    // _offerCatalogKgPerBagSheetIfNeeded
    if (isBagU(wire) && !kNow && r) setBagPrompt({ name, id: it.id })
    if (!isEdit) {
      setTimeout(async () => {
        if (seq !== pickSeq.current) return
        try {
          const d = await lastTradePurchaseDefaults(bid, it.id, supplierId, brokerId)
          if (seq === pickSeq.current) applyLastDefaults(d, wire, kNow, name, r)
          if (!d.source || d.source === 'none') applySmartDefaults(it.id, kNow != null)
        } catch { applySmartDefaults(it.id, kNow != null) }
      }, 300)
    } else applySmartDefaults(it.id, kNow != null)
  }

  const onUnitChange = (v0: string) => {
    const v = v0.trim().toLowerCase() === 'sack' ? 'bag' : v0
    setErr({})
    setUnit(v)
    if (v === 'box' || v === 'tin') { setRateFieldsPerKg(false); setKgPerUnit(null); setKgPerBag(''); setQtyMode('bags') }
    const hasCat = catalogKpb(row) != null
    if (!['kg', 'kgs', 'bag', 'sack', 'quintal', 'qtl'].includes(v.toLowerCase()) && !hasCat) { setKgPerUnit(null); setKgPerBag('') }
    if (isBagU(v)) {
      const kpb = catalogKpb(row)
      if (kpb) { setKgPerUnit(kpb); setKgPerBag(fmtQty(kpb)) }
      else if (clf.kgFromName) { setKgPerUnit(clf.kgFromName); setKgPerBag(fmtQty(clf.kgFromName)) }
      else if (catalogId && row) setBagPrompt({ name: String(row.name ?? itemText), id: catalogId })
    } else setQtyMode('bags')
  }
  const onRateBasis = (wantPerKg: boolean) => {
    if (wantPerKg === rateFieldsPerKg) return
    const l = num(landing), s = num(selling)
    if (k && k > 0) {
      if (l != null && l > 0) setLanding(fmtMoney(wantPerKg ? l / k : l * k))
      if (s != null && s > 0) setSelling(fmtMoney(wantPerKg ? s / k : s * k))
    }
    setRateFieldsPerKg(wantPerKg)
    try { localStorage.setItem(BASIS_KEY, wantPerKg ? 'kg' : 'bag') } catch { /* */ }
  }

  /** _validateAndBuildLine */
  const validate = (): LineDraft | null => {
    const name = itemText.trim()
    const unitLow = unit.trim().toLowerCase()
    const e: Record<string, string | null> = {}
    e.item = !name ? 'Enter an item' : !catalogId ? 'Pick a catalog item from the list' : null
    const frac = ['bag', 'sack', 'box', 'tin'].includes(unitLow) && Math.abs(qtyVal - Math.round(qtyVal)) > 1e-6
    e.qty = qtyVal <= 0 ? 'Quantity must be greater than zero' : frac ? `Use a whole number for ${unitLow} lines (no decimals)` : null
    if (!e.qty && qtyMode === 'kg' && isBagU(unitLow) && k && rawQty > 0 && Math.abs(rawQty / k - Math.round(rawQty / k)) > 1e-6)
      e.qty = `Kg must convert to a whole bag count. Use a multiple of ${fmtQty(k)} kg.`
    e.unit = unitGuard(row, unit) ?? (unit.trim() ? null : 'Unit is required')
    e.kg = null
    if (isBagU(unitLow) && !(k && k > 0)) e.kg = 'Kg per bag is required for bag lines. Enter it below, or use the catalog prompt when offered.'
    else if (clf.type === 'weightBag' && !(k && k > 0)) e.kg = 'Kg per bag required'
    const rateIn = ratesPerKg ? (landingPerKg() ?? 0) : (num(landing) ?? 0)
    e.landing = rateIn > 0 ? null : ratesPerKg ? (rateFieldsPerKg ? 'Enter a purchase rate per kg greater than zero' : 'Enter a purchase rate per bag greater than zero') : 'Enter a purchase rate greater than zero'
    const sv = selling.trim() ? num(selling) : 0
    e.selling = sv == null ? 'Enter a valid selling rate' : sv < 0 ? 'Selling rate cannot be negative' : null
    setErr(e)
    if (Object.values(e).some(Boolean)) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid=item-entry-sheet] [aria-invalid=true]')?.focus())
      return null
    }
    return buildLine()
  }
  const commit = async (close: boolean) => {
    const line = validate()
    if (!line) return
    if (priceOdd) {
      const { confirm } = await import('@/ui')
      if (!(await confirm({ title: 'Is this price right?', message: `One ${unit} costs ${formatMoney(nowPrice!)}. Last time it was ${formatMoney(lastPrice!)}.`, confirmLabel: 'Yes, save', cancelLabel: 'Change price' }))) return
    }
    onCommit(line, close)
    if (catalogId) {
      const r = num(landing); if (r != null && r > 0) SD.saveRate(catalogId, r)
      const q = num(qty); if (q != null && q > 0) SD.recordQty(catalogId, q)
    }
    if (!close) {
      pickSeq.current++
      setItemText(''); setCatalogId(null); setKgPerUnit(null); setQty('1'); setUnit('kg'); setLanding(''); setDisc(''); setTax(''); setSelling('')
      setKgPerBag(''); setFreight(''); setDelivered(''); setBillty(''); setFreightType('separate'); setErr({}); setHsn(null); setItemCode(null)
      setNotes(''); setAutofillHint(null); setRateFieldsPerKg(prefersPerKg()); setQtyMode('bags')
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-testid=item-entry-sheet] [role=combobox]')?.focus())
    }
  }
  const tryClose = async () => {
    if (previewKey !== baseline.current && itemText.trim()) {
      const { confirm } = await import('@/ui')
      if (!(await confirm({ title: 'Discard this line?', message: 'Changes to this item will be lost.', confirmLabel: 'Discard', danger: true }))) return
    }
    onClose()
  }

  const items: PickItem[] = useMemo(() => catalog.map((r) => {
    const name = String(r.name ?? '').trim()
    return { id: String(r.id), label: name, subtitle: catalogSubtitle(r), search: [name, r.item_code, r.hsn_code, r.barcode].filter(Boolean).join(' ') }
  }), [catalog])
  const pv = (preview?.lines as Row[] | undefined)?.[0]
  const lineTotal = num(pv?.line_total), profit = num(pv?.line_profit ?? preview?.total_line_profit)
  const qtyLabel = qtyMode === 'kg' && isBagU(unit) ? 'Qty (kg)' : ({ bag: 'Bags', sack: 'Bags', box: 'Boxes', tin: 'Tins' } as Record<string, string>)[unit.trim().toLowerCase()] ?? (['kg', 'kgs', 'quintal', 'qtl'].includes(unit.trim().toLowerCase()) ? 'Qty (kg)' : 'Qty')
  const dim = ratesPerKg ? (rateFieldsPerKg ? 'kg' : 'bag') : unit.trim() || 'unit'
  const unitLow = unit.trim().toLowerCase()
  const banners: { text: string; action?: [string, () => void] }[] = []
  if (clf.kgFromName && unitLow === 'kg' && qtyVal > 0 && Math.abs(qtyVal - clf.kgFromName) <= 0.01 * Math.max(1, clf.kgFromName))
    banners.push({ text: `This name looks like a ${fmtQty(clf.kgFromName)} kg pack. Record as 1 bag instead?`, action: ['Use 1 bag', () => { setUnit('bag'); setQty('1'); setKgPerUnit(clf.kgFromName); setKgPerBag(fmtQty(clf.kgFromName!)) }] })
  if (isBagU(unitLow) && k && qtyVal > 0 && (qtyVal * k > 50000 || qtyVal > 200))
    banners.push({ text: `Did you mean ${fmtQty(qtyVal)} kg (not ${fmtQty(qtyVal)} bags × ${fmtQty(k)} kg)?`, action: ['Use kg', () => { setUnit('kg'); setQty(fmtQty(qtyVal)); setKgPerUnit(null); setKgPerBag('') }] })
  if (misconfiguredLooseKg(row) && (isBagU(unitLow) || (err.unit ?? '').includes('loose KG')))
    banners.push({ text: 'This item should use bag tracking (e.g. 30 kg per bag). Fix the catalog unit, then enter bags here.' })
  if (clf.type === 'weightBag' && clf.kgFromName && unitLow === 'kg')
    banners.push({ text: `Name looks like a ${fmtQty(clf.kgFromName)} kg/bag item — quantity is in kg, not bags. Switch unit to bag to count bags.` })
  // Bag price typed in the kg box (or the reverse) makes the bill 50 times wrong: compare with the last price paid.
  const lastPrice = num(row?.last_purchase_price), nowPrice = num(landing) ? buildLine().landingCost : null
  const sameUnit = unitLow === String(row?.default_unit ?? '').trim().toLowerCase()
  const ratio = sameUnit && lastPrice && nowPrice ? nowPrice / lastPrice : 1
  const priceOdd = ratio > 5 || ratio < 0.2
  const versus = rateWord(memory, nowPrice, unit, k)
  const switchBasis = ratesPerKg && ((ratio > 5 && rateFieldsPerKg) || (ratio < 0.2 && !rateFieldsPerKg))
  const softWarn: string[] = []
  if (more && freightType === 'included' && (num(freight) ?? 0) > 1e-9) softWarn.push('Freight is set to Included — the freight value may not add to the line total. Use Separate if you need to add it.')
  if (more && profit != null && (num(selling) ?? 0) > 0 && lineTotal != null && profit < Math.max(50, lineTotal * 0.01)) softWarn.push('Profit looks unusually low after tax and charges — check Tax % and rates.')

  return (
    <Sheet open={open} onClose={() => void tryClose()} title={isEdit ? 'Edit item' : 'Add item'} size="full" guide="item-entry"
      footer={
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3" data-testid="line-preview">
            <span className="text-base font-semibold text-text">Line total</span>{' '}
            <span className="text-2xl font-extrabold whitespace-nowrap text-text">{lineTotal != null ? formatMoney(lineTotal) : '—'}</span>
          </div>
          <div className={clsx('grid gap-3', !isEdit && 'grid-cols-2')}>
            {!isEdit && <Button variant="secondary" block onClick={() => void commit(false)}>Add another</Button>}
            <Button block onClick={() => void commit(true)}>Save item</Button>
          </div>
        </div>
      }>
      <div className="flex flex-col gap-4" data-testid="item-entry-sheet">
        <SearchPick label="Item" required autoFocus={!init} placeholder="Type item name or code" items={items} value={itemText} priorityIds={priorityIds}
          onPick={(it) => void onPick(it)} error={err.item}
          onClear={() => { pickSeq.current++; setCatalogId(null); setItemText(''); setKgPerUnit(null); setKgPerBag(''); setAutofillHint(null); setHsn(null); setItemCode(null) }}
          status={catalog.length === 0 ? <p className="text-base text-body">Loading items…</p> : undefined} />
        {itemText.trim() && <>
        {banners.map((b) => (
          <div key={b.text} className="flex flex-col items-start gap-2 rounded-xl border border-border-strong bg-surface2 p-4 text-base font-semibold text-text">
            <span>{b.text}</span>
            {b.action && <Button small variant="secondary" onClick={b.action[1]}>{b.action[0]}</Button>}
          </div>
        ))}
        {memory && <LastTime key={memory.item_id} memory={memory} supplierId={supplierId} group={group} typeName={row?.type_name ? String(row.type_name) : undefined} />}
        <section className="flex flex-col gap-2" aria-label="How many">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-bold text-text">How many?</h3>
            {unitChoices.length > 1 && unitChoices.length <= 3 && (
              <div role="group" aria-label="Unit" className="flex w-44 gap-1 rounded-xl bg-surface2 p-1">
                {unitChoices.map((u) => <button key={u} type="button" aria-pressed={unitLow === u} onClick={() => unitLow !== u && onUnitChange(u)} className={seg(unitLow === u)}>{cap(u)}</button>)}
              </div>
            )}
          </div>
          {unitChoices.length > 3 && <Select label="Unit" required value={unit} onChange={(e) => onUnitChange(e.target.value)} options={unitChoices.map((u) => ({ value: u, label: cap(u) }))} />}
          {err.unit && <p role="alert" className="text-base font-medium text-error">{err.unit}</p>}
          <div className="flex items-start gap-2">
            <button type="button" aria-label="One less" disabled={rawQty <= 1} onClick={() => setQty(fmtQty(Math.max(1, rawQty - 1)))} className={STEP}>−</button>
            <div className="min-w-0 flex-1"><Input label={qtyLabel} required inputMode="decimal" value={qty} error={err.qty ?? undefined} onFocus={(e) => e.target.select()} onChange={(e) => { setQty(e.target.value); setErr((x) => ({ ...x, qty: null })) }} /></div>
            <button type="button" aria-label="One more" onClick={() => setQty(fmtQty(rawQty + 1))} className={STEP}>+</button>
            {isBagU(unit) && (
              <div className="w-28 shrink-0 tablet:w-40"><Input label="Kg/bag" required inputMode="decimal" value={kgPerBag} error={err.kg ?? undefined} onFocus={(e) => e.target.select()}
                onChange={(e) => { setKgPerBag(e.target.value); const v = num(e.target.value); setKgPerUnit(v != null && v > 0 ? v : null) }} /></div>
            )}
          </div>
          {!isBagU(unit) && err.kg && <p role="alert" className="text-base text-error">{err.kg}</p>}
          {qtyVal > 0 && isBagU(unit) && k && <p className="text-base font-semibold text-body" data-testid="qty-summary">{`${fmtQty(qtyVal)} ${plural(qtyVal, unit)} = ${fmtQty(qtyVal * k)} kg`}</p>}
        </section>
        <section className="flex flex-col gap-2" aria-label="Price">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <h3 className="text-lg font-bold text-text">Price</h3>
          {ratesPerKg && (
            <div role="group" aria-label="Rate basis" className="flex w-44 gap-1 rounded-xl bg-surface2 p-1">
              {[true, false].map((perKg) => (
                <button key={String(perKg)} type="button" aria-pressed={rateFieldsPerKg === perKg} onClick={() => onRateBasis(perKg)} className={seg(rateFieldsPerKg === perKg)}>{perKg ? 'Per kg' : 'Per bag'}</button>
              ))}
            </div>
          )}
          </div>
          {autofillHint && !memory?.last && <p className="text-sm leading-5 text-body">{autofillHint}</p>}
          <div className="grid grid-cols-2 items-start gap-2">
          <Input label={`Buy ₹/${dim}`} required inputMode="decimal" value={landing} error={err.landing ?? undefined} onFocus={(e) => e.target.select()} onChange={(e) => { setLanding(e.target.value); setErr((x) => ({ ...x, landing: null })) }} />
          <Input label={`Sell ₹/${dim}`} inputMode="decimal" value={selling} error={err.selling ?? undefined} placeholder="Optional" onChange={(e) => { setSelling(e.target.value); setErr((x) => ({ ...x, selling: null })) }} />
          </div>
          {!priceOdd && ((ratesPerKg && k && (num(landing) ?? 0) > 0) || versus) && (
            <p className="flex flex-wrap gap-x-3 text-base font-semibold text-body">
              {ratesPerKg && k && <span data-testid="rate-equals">{rateFieldsPerKg ? `= ${formatMoney(num(landing)! * k)} per bag` : `= ${formatMoney(num(landing)! / k)} per kg`}</span>}
              {versus && <span data-testid="rate-versus" className={versus.endsWith('above usual') ? 'text-error' : 'text-success'}>{versus}</span>}
            </p>
          )}
          {profit != null && (num(selling) ?? 0) > 0 && <p className="text-base font-semibold text-body" data-testid="line-profit">Profit on this line {formatMoney(profit)}</p>}
          {priceOdd && (
            <div role="alert" data-testid="price-odd" ref={showWarning} className="flex flex-col items-start gap-2 rounded-xl border-2 border-error bg-white p-4 text-base text-text">
              <p><b>Check this price.</b> {`It makes one ${unit} ${formatMoney(nowPrice!)}. Last time it was ${formatMoney(lastPrice!)}.`}</p>
              {switchBasis && <Button small variant="secondary" onClick={() => setRateFieldsPerKg((v) => !v)}>{rateFieldsPerKg ? 'I typed the price for 1 bag' : 'I typed the price for 1 kg'}</Button>}
            </div>
          )}
        </section>
        <button type="button" className="-my-2 flex min-h-12 items-center gap-2 self-start text-base font-semibold text-primary" aria-expanded={more} onClick={() => setMore((m) => !m)}>
          Tax, freight and notes {more ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </button>
        {more && (
          <div className="flex flex-col gap-3">
            {isBagU(unit) && k != null && k > 0 && (
              <div role="group" aria-label="Quantity entry" className="flex gap-1 rounded-xl bg-surface2 p-1">
                {(['Bags', 'Kg'] as const).map((l) => (
                  <button key={l} type="button" aria-pressed={(qtyMode === 'kg') === (l === 'Kg')} onClick={() => { setQtyMode(l === 'Bags' ? 'bags' : 'kg'); setErr((x) => ({ ...x, qty: null })) }}
                    className={seg((qtyMode === 'kg') === (l === 'Kg'))}>{l === 'Bags' ? 'Count in bags' : 'Count in total kg'}</button>
                ))}
              </div>
            )}
            <div role="group" aria-label="Tax mode" className="flex gap-1 rounded-xl bg-surface2 p-1">
              {([['exclusive', 'Excl GST'], ['inclusive', 'Incl GST'], ['none', 'No GST']] as [TaxMode, string][]).map(([m, l]) => (
                <button key={m} type="button" aria-pressed={taxMode === m}
                  onClick={() => {
                    setTaxMode(m)
                    try { localStorage.setItem(TAX_PREF_KEY, m) } catch { /* */ }
                    if (m === 'none') setTax('')
                    else if (!tax.trim()) { const rt = num(row?.tax_percent); if (rt != null && rt > 0) setTax(rt.toFixed(2)) }
                  }}
                  className={seg(taxMode === m)}>{l}</button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Discount %" inputMode="decimal" value={disc} onChange={(e) => setDisc(e.target.value)} />
              <Input label="Tax %" inputMode="decimal" value={tax} disabled={taxMode === 'none'} onChange={(e) => setTax(e.target.value)} />
              <Input label="Freight value" inputMode="decimal" value={freight} onChange={(e) => setFreight(e.target.value)} />
              <Select label="Freight type" value={freightType} onChange={(e) => setFreightType(e.target.value)} options={[{ value: 'separate', label: 'Separate' }, { value: 'included', label: 'Included' }]} />
              <Input label="Delivered rate" inputMode="decimal" value={delivered} onChange={(e) => setDelivered(e.target.value)} />
              <Input label="Billty rate" inputMode="decimal" value={billty} onChange={(e) => setBillty(e.target.value)} />
            </div>
            <Input label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            {softWarn.map((w) => <p key={w} className="rounded-md bg-surface2 px-3 py-2 text-base font-semibold text-text">{w}</p>)}
          </div>
        )}
        {((num(tax) ?? 0) > 0 || isBagU(unit) || clf.type === 'weightBag') && (hsn || itemCode) && (
          <p className="text-sm text-muted">{[hsn && `HSN: ${hsn}`, itemCode && `Item code: ${itemCode}`].filter(Boolean).join(' · ')}</p>
        )}
        </>}
      </div>
      {bagPrompt && <BagWeightPrompt name={bagPrompt.name} itemId={bagPrompt.id} onDone={(kg) => {
        setBagPrompt(null)
        if (kg) { setKgPerUnit(kg); setKgPerBag(fmtQty(kg)); setFresh((m) => ({ ...m, [bagPrompt.id]: { ...(rowById(bagPrompt.id) ?? {}), default_kg_per_bag: kg, default_unit: 'bag' } })) }
      }} />}
    </Sheet>
  )
}

/** _offerCatalogKgPerBagSheetIfNeeded — saves kg/bag (and renamed item) to the catalog. */
function BagWeightPrompt({ name, itemId, onDone }: { name: string; itemId: string; onDone: (kg: number | null) => void }) {
  const bid = useBusinessId()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const kg = num(text)
  const base = name.replace(/\s*\d+(?:\.\d+)?\s*KG\s*$/i, '').trim()
  const newName = kg && kg > 0 ? `${base} ${Math.abs(kg - Math.round(kg)) < 1e-6 ? Math.round(kg) : kg.toFixed(1)}KG`.trim() : null
  const save = async () => {
    if (!kg || kg <= 0 || !newName) return
    setBusy(true)
    try {
      const { api, bizPath } = await import('@/api/client')
      await api(bizPath(bid, `/catalog-items/${itemId}`), { method: 'PATCH', body: { name: newName, default_kg_per_bag: kg, default_unit: 'bag' } })
      onDone(kg)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save bag weight.')
      setBusy(false)
    }
  }
  return (
    <div role="dialog" aria-label="Missing bag weight" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <div className="flex w-[min(420px,92vw)] flex-col gap-3 rounded-lg bg-card p-5">
        <h2 className="text-lg font-bold text-text">Missing bag weight</h2>
        <p className="text-sm text-body">{`Enter kg per bag for "${name}" so totals calculate correctly. This is saved to the catalog.`}</p>
        <Input label="KG per bag" inputMode="decimal" autoFocus value={text} onChange={(e) => setText(e.target.value)} error={error ?? undefined} />
        {newName && <p className="rounded-md bg-surface2 px-3 py-2 text-sm">{`Item will be renamed to:\n"${newName}"`}</p>}
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={() => onDone(null)}>Skip</Button>
          <Button block loading={busy} onClick={() => void save()}>Save</Button>
        </div>
      </div>
    </div>
  )
}
