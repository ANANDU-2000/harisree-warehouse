/**
 * Port of wizard/purchase_fast_items_step.dart, tablet/purchase_tablet_item_list.dart,
 * widgets/purchase_entry_summary_strip.dart, wizard/purchase_review_tally_step.dart and widgets/purchase_saved_sheet.dart.
 * All money shown here is from POST /preview-lines (or the saved purchase); nothing is recomputed.
 */
import type { ReactNode } from 'react'
import { ChevronRight, Pencil, Plus, Trash2 } from '@/ui/icons'
import { Button, Sheet, SuccessTick, confirm, formatDate, formatMoney } from '@/ui'
import type { Row } from '../api'
import { CM_FLAT_BAG, CM_FLAT_BOX, CM_FLAT_INVOICE, CM_FLAT_KG, CM_FLAT_TIN, CM_PERCENT, parseDec, type LineDraft, type PurchaseDraft } from '../domain/purchaseDraft'
import { setDraft, useDraft } from './store'

const fmtQty = (n: number) => (Math.abs(n - Math.round(n)) < 1e-9 ? String(Math.round(n)) : String(Number(n.toFixed(3))))
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const previewLine = (pv: Row | null, i: number) => ((pv?.lines as Row[] | undefined) ?? []).find((r) => Number(r.index) === i) ?? (pv?.lines as Row[] | undefined)?.[i]
const qtyHuman = (l: LineDraft) => {
  const u = l.unit.trim()
  const bag = ['bag', 'sack'].includes(u.toLowerCase())
  const q = `${fmtQty(l.qty)} ${u}${l.qty !== 1 && ['bag', 'sack', 'tin'].includes(u.toLowerCase()) ? 's' : l.qty !== 1 && u.toLowerCase() === 'box' ? 'es' : ''}`
  return bag && l.kgPerUnit ? `${q}, ${fmtQty(l.qty * l.kgPerUnit)} kg` : q
}
const pRate = (l: LineDraft) => `${formatMoney(l.landingCost)} per ${l.unit.trim() || 'unit'}${l.landingCostPerKg && l.kgPerUnit ? ` (${formatMoney(l.landingCostPerKg)} per kg)` : ''}`
const sRate = (l: LineDraft) => (l.sellingPrice == null ? '' : `Selling ${formatMoney(l.sellingPrice)} per ${l.unit.trim() || 'unit'}`)

/** Qty by unit + KG line (purchaseQuantityTotalsProvider; display only). */
function qtyTotalsLabel(lines: LineDraft[]): string {
  const by = new Map<string, number>()
  let kg = 0
  for (const l of lines) {
    const raw = l.unit.trim().toLowerCase()
    if (!raw) continue
    const u = raw === 'sack' ? 'bag' : raw
    by.set(u, (by.get(u) ?? 0) + l.qty)
    if (u === 'bag' && l.kgPerUnit && l.kgPerUnit > 0) kg += l.qty * l.kgPerUnit
    else if (u === 'kg') kg += l.qty
  }
  const parts = [...by.entries()].filter(([u]) => u !== 'kg').map(([u, v]) => `${fmtQty(v)} ${v === 1 ? u : u === 'box' ? 'boxes' : ['bag', 'tin'].includes(u) ? `${u}s` : u}`)
  if (kg > 0) parts.push(`${fmtQty(kg)} kg`)
  return parts.join(', ') || '—'
}

/** purchase_entry_summary_strip.dart (server totals). */
export function SummaryStrip({ preview, loading, slim }: { preview: Row | null; loading: boolean; /** one line, while people talk */ slim?: boolean }) {
  const lines = useDraft((d) => d.lines)
  const sub = ((preview?.lines as Row[] | undefined) ?? []).reduce((s, r) => s + (parseDec(r.line_total) ?? 0), 0)
  const grand = parseDec(preview?.total_amount)
  const tiles: [string, string][] = [
    ['Quantity', qtyTotalsLabel(lines)],
    ['Subtotal', preview ? formatMoney(sub) : '—'],
    ['Charges', preview && grand != null ? formatMoney(grand - sub) : '—'],
  ]
  if (slim) return (
    <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-end gap-x-4 px-2" data-testid="wizard-summary" aria-busy={loading}>
      <p className="text-base font-semibold text-body">{lines.length > 0 && qtyTotalsLabel(lines)}</p>
      <p className="text-2xl font-extrabold whitespace-nowrap text-primary" data-testid="wizard-grand-total">{grand != null ? formatMoney(grand) : ''}</p>
    </div>
  )
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4 text-base shadow-sm" data-testid="wizard-summary" aria-busy={loading}>
      {tiles.map(([k, v]) => (
        <div key={k} className="flex items-baseline justify-between gap-3"><p className="text-body">{k}</p><p className="font-semibold whitespace-nowrap text-text">{v}</p></div>
      ))}
      <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2"><p className="text-lg font-bold text-text">Total</p>
        <p className="text-2xl font-extrabold whitespace-nowrap text-primary" data-testid="wizard-grand-total">{grand != null ? formatMoney(grand) : '—'}</p></div>
    </div>
  )
}

export function ItemsList({ preview, onAdd, onEdit, justAdded, onDismissJustAdded }: {
  preview: Row | null; onAdd: () => void; onEdit: (i: number) => void; justAdded: string | null; onDismissJustAdded: () => void
}) {
  const lines = useDraft((d) => d.lines)
  const hasSupplier = useDraft((d) => !!d.supplierId)
  return (
    <section className="flex flex-col gap-3" aria-label="Items">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold text-text">{`Items (${lines.length})`}</h2>
        {lines.length > 0 && (
          <button type="button" className="-my-2 min-h-11 px-2 font-bold whitespace-nowrap text-error" onClick={async () => {
            if (await confirm({ title: 'Clear all items?', message: 'Every line on this purchase will be removed.', confirmLabel: 'Clear all', danger: true })) setDraft((d) => ({ ...d, lines: [] }))
          }}>Clear all</button>
        )}
      </div>
      {!hasSupplier && <p className="rounded-md border border-border-strong bg-white text-text px-3 py-2 text-sm font-semibold"><b>Supplier required</b> · Pick a supplier first, then add items.</p>}
      {justAdded && (
        <div className="flex items-center justify-between rounded-md bg-success-bg px-3 py-2 text-sm font-semibold text-success">
          <span className="min-w-0 break-words">{`Added · ${justAdded}`}</span><button type="button" className="shrink-0 font-bold" onClick={onDismissJustAdded}>Dismiss</button>
        </div>
      )}
      {lines.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl bg-surface2 p-6 text-center">
          <img src="/scenes/empty-purchases.svg" alt="" className="mb-1 h-28 w-auto" />
          <p className="font-bold text-text">No items yet</p><p className="text-sm text-muted">Add your first purchase line.</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {lines.map((l, i) => {
            const t = parseDec(previewLine(preview, i)?.line_total)
            return (
              <li key={`${l.catalogItemId}-${i}`} className="flex flex-wrap items-center gap-x-1 rounded-xl border border-border bg-card p-3" data-testid="wizard-line">
                <button type="button" className="w-full min-w-0 text-left tablet:w-auto tablet:flex-1" onClick={() => onEdit(i)}>
                  <p className="break-words text-base font-semibold text-text">{l.itemName}</p>
                  <p className="text-[15px] text-body">{`${qtyHuman(l)} at ${pRate(l)}`}</p>
                </button>
                <p className="mr-auto shrink-0 text-lg font-bold whitespace-nowrap text-text tablet:mr-2">{t != null ? formatMoney(t) : '—'}</p>
                <button type="button" aria-label={`Edit ${l.itemName}`} className="grid size-11 place-items-center rounded-full hover:bg-surface2" onClick={() => onEdit(i)}><Pencil className="size-4" /></button>
                <button type="button" aria-label={`Remove ${l.itemName}`} className="grid size-11 place-items-center rounded-full text-error hover:bg-error-bg"
                  onClick={() => setDraft((d) => ({ ...d, lines: d.lines.filter((_, j) => j !== i) }))}><Trash2 className="size-4" /></button>
              </li>
            )
          })}
        </ul>
      )}
      <Button variant="secondary" className="tablet:self-start tablet:px-6" icon={<Plus className="size-5" />} onClick={onAdd} disabled={!hasSupplier}>Add item</Button>
    </section>
  )
}

function termsLines(d: PurchaseDraft): string[] {
  const out: string[] = []
  if (d.paymentDays != null) out.push(`Payment: ${d.paymentDays} days`)
  if (d.headerDiscountPercent) out.push(`Discount: ${d.headerDiscountPercent.toFixed(2)}%`)
  if (d.brokerId) {
    if (d.commissionMode === CM_PERCENT && d.commissionPercent) out.push(`Commission: ${d.commissionPercent.toFixed(2)}%`)
    const m = d.commissionMoney
    if (m) {
      const per: Record<string, string> = { [CM_FLAT_INVOICE]: ' (once on bill)', [CM_FLAT_KG]: ' / kg × line kg', [CM_FLAT_BAG]: ' / bag × line bags', [CM_FLAT_BOX]: ' / box × line boxes', [CM_FLAT_TIN]: ' / tin × line tins' }
      out.push(`Commission: ₹${m.toFixed(2)}${per[d.commissionMode] ?? ''}`)
    }
  }
  if (d.deliveredRate) out.push(`Delivered rate: ₹${d.deliveredRate.toFixed(2)}`)
  if (d.billtyRate) out.push(`Billty rate: ₹${d.billtyRate.toFixed(2)}`)
  if (d.freightType === 'included') out.push('Freight: included in rate')
  else if (d.freightAmount) out.push(`Freight: ${formatMoney(d.freightAmount)}`)
  return out
}

/** purchase_review_tally_step.dart */
export function ReviewStep({ preview, onEditLine, showProfit }: { preview: Row | null; onEditLine: (i: number) => void; showProfit: boolean }) {
  const d = useDraft((x) => x)
  const terms = termsLines(d)
  const grand = parseDec(preview?.total_amount)
  const profit = parseDec(preview?.total_line_profit)
  const legacy = d.lines.some((l) => l.lineDiscountPercent || l.freightValue || l.deliveredRate || l.billtyRate)
  return (
    <section className="flex flex-col gap-4" aria-label="Review" data-testid="wizard-review">
      <div className="rounded-lg border border-border bg-card p-4">
        <p className="text-lg font-extrabold text-text">{d.supplierName ?? '—'}</p>
        <p className="text-sm text-body">{[d.brokerName, formatDate(ymd(d.purchaseDate)), d.invoiceNumber].filter(Boolean).join(' · ')}</p>
        {terms.length > 0 && <p className="mt-1 text-base text-text">{terms.join(' · ')}</p>}
      </div>
      {legacy && <p className="rounded-md bg-info-bg px-3 py-2 text-sm text-info">Some lines carry older per-line charges or discounts. Expanded details show stored line values.</p>}
      <ol className="flex flex-col gap-2">
        {d.lines.map((l, i) => {
          const pl = previewLine(preview, i)
          return (
            <li key={`${l.catalogItemId}-${i}`}>
              <details className="rounded-lg border border-border bg-card p-3">
                <summary className="flex cursor-pointer items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-bold break-words text-text">{l.itemName}</span>
                    <span className="block text-sm text-body">{`${qtyHuman(l)} at ${pRate(l)}`}{sRate(l) && <span className="block">{sRate(l)}</span>}</span>
                  </span>
                  <span className="font-bold whitespace-nowrap">{parseDec(pl?.line_total) != null ? formatMoney(parseDec(pl?.line_total)!) : '—'}</span>
                </summary>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm" aria-label="View details — line math">
                  <dt className="text-muted">Line gross (qty × purchase)</dt><dd className="text-right">{parseDec(pl?.line_landing_gross) != null ? formatMoney(parseDec(pl?.line_landing_gross)!) : '—'}</dd>
                  {l.lineDiscountPercent ? <><dt className="text-muted">Line discount</dt><dd className="text-right">{`${l.lineDiscountPercent}%`}</dd></> : null}
                  {l.taxPercent ? <><dt className="text-muted">Tax on line</dt><dd className="text-right">{`${l.taxPercent}%`}</dd></> : null}
                  {l.freightValue ? <><dt className="text-muted">Line freight</dt><dd className="text-right">{`+ ${formatMoney(l.freightValue)}`}</dd></> : null}
                  {l.deliveredRate ? <><dt className="text-muted">Line delivered</dt><dd className="text-right">{`+ ${formatMoney(l.deliveredRate)}`}</dd></> : null}
                  {l.billtyRate ? <><dt className="text-muted">Line billty</dt><dd className="text-right">{`+ ${formatMoney(l.billtyRate)}`}</dd></> : null}
                  {showProfit && parseDec(pl?.line_profit) != null && <><dt className="text-muted">Est. line retail margin</dt><dd className="text-right">{formatMoney(parseDec(pl?.line_profit)!)}</dd></>}
                </dl>
                <button type="button" className="mt-2 font-bold text-primary" onClick={() => onEditLine(i)}>Edit line</button>
              </details>
            </li>
          )
        })}
      </ol>
      <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4 text-base">
        <div className="flex items-baseline justify-between gap-3"><p className="text-body">Quantity</p><p className="font-semibold">{qtyTotalsLabel(d.lines)}</p></div>
        {showProfit && profit != null && <div className="flex items-baseline justify-between gap-3"><p className="text-body">Expected profit</p><p className="font-semibold">{formatMoney(profit)}</p></div>}
        <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2"><p className="text-lg font-bold">Total</p><p className="text-2xl font-extrabold whitespace-nowrap text-primary" data-testid="review-grand-total">{grand != null ? formatMoney(grand) : '—'}</p></div>
      </div>
    </section>
  )
}

export type SavedChoice = 'delivery_yes' | 'delivery_no' | 'add_more' | 'edit_missing' | 'later_missing' | 'home' | 'detail' | 'print' | 'email'
/** purchase_saved_sheet.dart */
export function SavedSheet({ saved, wasEdit, fallback, onChoose, send }: { send?: ReactNode; saved: Row | null; wasEdit: boolean; fallback: { supplier: string | null; date: Date }; onChoose: (c: SavedChoice) => void }) {
  if (!saved) return null
  const sup = String(saved.supplier_name ?? '').trim() || fallback.supplier?.trim() || 'Supplier —'
  const date = formatDate(String(saved.purchase_date ?? '') || ymd(fallback.date))
  const lines = Array.isArray(saved.lines) ? saved.lines.length : 0
  const updates = Array.isArray(saved.stock_updates) ? (saved.stock_updates as Row[]) : []
  const missing = saved.has_missing_details === true || String(saved.has_missing_details).toLowerCase() === 'true'
  const item = (c: SavedChoice, title: string, sub?: string) => (
    <button type="button" onClick={() => onChoose(c)} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left first:rounded-t-2xl last:rounded-b-2xl hover:bg-surface2">
      <span className="min-w-0 flex-1"><span className="block text-base font-semibold text-text">{title}</span>{sub && <span className="block text-sm text-body">{sub}</span>}</span>
      <ChevronRight aria-hidden className="size-5 shrink-0 text-muted" />
    </button>
  )
  return (
    <Sheet open size="full" onClose={() => onChoose('home')} title={wasEdit ? 'Purchase updated' : 'Purchase saved'}>
      <div className="flex flex-col gap-5" data-testid="purchase-saved-sheet">
        <div className="flex flex-col items-center gap-1 pt-2 text-center">
          <SuccessTick />
          <p className="mt-1 text-xl font-extrabold text-success">{wasEdit ? 'Purchase updated' : 'Purchase saved'}</p>
          <p className="text-4xl font-extrabold whitespace-nowrap text-text">{formatMoney(parseDec(saved.total_amount) ?? 0)}</p>
          <p className="text-lg font-semibold text-text">{sup}</p>
          <p className="text-base text-body">{`${date} · ${lines} ${lines === 1 ? 'item' : 'items'} · ${String(saved.human_id ?? '')}`}</p>
        </div>
        {updates.length > 0 && (
          <div className="rounded-xl bg-success-bg p-4 text-base">
            <p className="font-bold text-success">Stock updated</p>
            {updates.slice(0, 6).map((u, i) => <p key={i}>{`${u.item_name ?? u.name ?? 'Item'}: ${u.old_qty ?? '—'} → ${u.new_qty ?? '—'} ${u.unit ?? ''}`.trim()}</p>)}
          </div>
        )}
        {!wasEdit && (
          <div className="flex flex-col gap-3 rounded-2xl border border-border p-4">
            <p className="text-lg font-bold text-text">Have the goods arrived?</p>
            <div className="btn-fill grid grid-cols-2 gap-3"><Button variant="secondary" block onClick={() => onChoose('delivery_no')}>Not yet</Button><Button block onClick={() => onChoose('delivery_yes')}>Yes, receive</Button></div>
          </div>
        )}
        {send}
        <div className="flex flex-col divide-y divide-border rounded-2xl border border-border">
          {item('detail', 'View bill')}
          {missing && item('edit_missing', 'Add missing details', 'Broker, payment days or freight are not filled in')}
          {item('add_more', 'New purchase')}
          {item('print', 'Print')}
          {item('email', 'Email')}
        </div>
      </div>
    </Sheet>
  )
}
