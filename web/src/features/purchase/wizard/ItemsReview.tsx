/**
 * Port of wizard/purchase_fast_items_step.dart, tablet/purchase_tablet_item_list.dart,
 * widgets/purchase_entry_summary_strip.dart, wizard/purchase_review_tally_step.dart and widgets/purchase_saved_sheet.dart.
 * All money shown here is from POST /preview-lines (or the saved purchase); nothing is recomputed.
 */
import { Pencil, Plus, Trash2 } from '@/ui/icons'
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
  return bag && l.kgPerUnit ? `${fmtQty(l.qty)} ${u} • ${fmtQty(l.qty * l.kgPerUnit)} kg` : `${fmtQty(l.qty)} ${u}`
}
const pRate = (l: LineDraft) => (l.landingCostPerKg && l.kgPerUnit ? `P ₹${l.landingCostPerKg.toFixed(2)}/kg` : `P ₹${l.landingCost.toFixed(2)}/${l.unit.trim() || 'unit'}`)
const sRate = (l: LineDraft) => (l.sellingPrice == null ? 'S —' : l.kgPerUnit && l.landingCostPerKg ? `S ₹${(l.sellingPrice / l.kgPerUnit).toFixed(2)}/kg` : `S ₹${l.sellingPrice.toFixed(2)}/${l.unit.trim() || 'unit'}`)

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
  const parts = [...by.entries()].filter(([u]) => u !== 'kg').map(([u, v]) => `${fmtQty(v)} ${u.toUpperCase()}`)
  if (kg > 0) parts.push(`${fmtQty(kg)} KG`)
  return parts.join(' • ') || '—'
}

/** purchase_entry_summary_strip.dart (server totals). */
export function SummaryStrip({ preview, loading }: { preview: Row | null; loading: boolean }) {
  const lines = useDraft((d) => d.lines)
  const sub = ((preview?.lines as Row[] | undefined) ?? []).reduce((s, r) => s + (parseDec(r.line_total) ?? 0), 0)
  const grand = parseDec(preview?.total_amount)
  const tiles: [string, string][] = [
    ['QTY', qtyTotalsLabel(lines)],
    ['SUBTOTAL', preview ? formatMoney(sub) : '—'],
    ['CHARGES', preview && grand != null ? formatMoney(grand - sub) : '—'],
  ]
  return (
    <div className="flex flex-wrap items-stretch gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm backdrop-blur-xl" data-testid="wizard-summary" aria-busy={loading}>
      {tiles.map(([k, v]) => (
        <div key={k} className="min-w-24 flex-1"><p className="text-[11px] font-semibold tracking-wide text-muted">{k}</p><p className="font-semibold text-text">{v}</p></div>
      ))}
      <div className="min-w-32 flex-1 text-right"><p className="text-xs font-bold text-muted">GRAND TOTAL</p>
        <p className="text-2xl font-extrabold text-primary" data-testid="wizard-grand-total">{grand != null ? formatMoney(grand) : '—'}</p></div>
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
          <button type="button" className="font-bold text-error" onClick={async () => {
            if (await confirm({ title: 'Clear all items?', message: 'Every line on this purchase will be removed.', confirmLabel: 'Clear all', danger: true })) setDraft((d) => ({ ...d, lines: [] }))
          }}>Clear all</button>
        )}
      </div>
      {!hasSupplier && <p className="rounded-md bg-warning-bg px-3 py-2 text-sm font-semibold text-warning"><b>Supplier required</b> · Pick a supplier on the Party step to add catalog lines.</p>}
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
              <li key={`${l.catalogItemId}-${i}`} className="flex items-center gap-2 rounded-xl border border-border bg-card p-3" data-testid="wizard-line">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onEdit(i)}>
                  <p className="line-clamp-2 break-words font-semibold text-text">{l.itemName}</p>
                  <p className="text-sm text-body">{`${qtyHuman(l)}  ·  ${pRate(l)}`}</p>
                </button>
                <p className="shrink-0 font-bold text-text">{t != null ? formatMoney(t) : '—'}</p>
                <button type="button" aria-label={`Edit ${l.itemName}`} className="grid size-10 place-items-center rounded-full hover:bg-surface2" onClick={() => onEdit(i)}><Pencil className="size-4" /></button>
                <button type="button" aria-label={`Remove ${l.itemName}`} className="grid size-10 place-items-center rounded-full text-error hover:bg-error-bg"
                  onClick={() => setDraft((d) => ({ ...d, lines: d.lines.filter((_, j) => j !== i) }))}><Trash2 className="size-4" /></button>
              </li>
            )
          })}
        </ul>
      )}
      <Button variant="secondary" icon={<Plus className="size-5" />} onClick={onAdd} disabled={!hasSupplier}>Add item</Button>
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
        <p className="mt-2 text-xs font-bold text-muted">Terms</p>
        <p className="text-sm text-text">{terms.length ? terms.join(' · ') : 'Terms: (none set)'}</p>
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
                    <span className="block truncate font-bold text-text">{`${i + 1}. ${l.itemName}`}</span>
                    <span className="block text-sm text-body">{`${qtyHuman(l)} · ${pRate(l)}  ·  ${sRate(l)}`}</span>
                  </span>
                  <span className="font-bold">{parseDec(pl?.line_total) != null ? formatMoney(parseDec(pl?.line_total)!) : '—'}</span>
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
      <div className="flex flex-wrap gap-4 rounded-lg bg-surface2 p-4">
        <div className="flex-1"><p className="text-xs font-bold text-muted">QTY</p><p className="font-bold">{qtyTotalsLabel(d.lines)}</p></div>
        {showProfit && <div className="flex-1"><p className="text-xs font-bold text-muted">EST. PROFIT</p><p className="font-bold">{profit != null ? formatMoney(profit) : '—'}</p></div>}
        <div className="flex-1 text-right"><p className="text-xs font-bold text-muted">GRAND TOTAL</p><p className="text-xl font-extrabold text-primary" data-testid="review-grand-total">{grand != null ? formatMoney(grand) : '—'}</p></div>
      </div>
    </section>
  )
}

export type SavedChoice = 'delivery_yes' | 'delivery_no' | 'add_more' | 'edit_missing' | 'later_missing' | 'home' | 'detail' | 'share' | 'print' | 'email'
/** purchase_saved_sheet.dart */
export function SavedSheet({ saved, wasEdit, fallback, onChoose }: { saved: Row | null; wasEdit: boolean; fallback: { supplier: string | null; date: Date }; onChoose: (c: SavedChoice) => void }) {
  if (!saved) return null
  const sup = String(saved.supplier_name ?? '').trim() || fallback.supplier?.trim() || 'Supplier —'
  const date = formatDate(String(saved.purchase_date ?? '') || ymd(fallback.date))
  const lines = Array.isArray(saved.lines) ? saved.lines.length : 0
  const updates = Array.isArray(saved.stock_updates) ? (saved.stock_updates as Row[]) : []
  const missing = saved.has_missing_details === true || String(saved.has_missing_details).toLowerCase() === 'true'
  const item = (c: SavedChoice, title: string, sub?: string) => (
    <button type="button" onClick={() => onChoose(c)} className="flex w-full flex-col rounded-md px-3 py-3 text-left hover:bg-surface2">
      <span className="font-bold text-text">{title}</span>{sub && <span className="text-sm text-muted">{sub}</span>}
    </button>
  )
  return (
    <Sheet open onClose={() => onChoose('home')} title={wasEdit ? 'Purchase updated' : 'Purchase saved'}>
      <div className="flex flex-col gap-4" data-testid="purchase-saved-sheet">
        <div className="flex flex-col items-center gap-1 text-center">
          <SuccessTick />
          <p className="mt-1 text-xl font-extrabold text-success">{wasEdit ? 'Purchase updated' : 'Purchase saved'}</p>
          <p className="text-sm font-bold text-muted">{String(saved.human_id ?? '')}</p>
          <p className="text-3xl font-extrabold text-text">{formatMoney(parseDec(saved.total_amount) ?? 0)}</p>
          <p className="text-sm text-body">{`${date} · ${sup} · ${lines} line(s)`}</p>
        </div>
        {updates.length > 0 && (
          <div className="rounded-lg bg-success-bg p-3 text-sm">
            <p className="font-bold text-success">Stock updated</p>
            {updates.slice(0, 6).map((u, i) => <p key={i}>{`${u.item_name ?? u.name ?? 'Item'}: ${u.old_qty ?? '—'} → ${u.new_qty ?? '—'} ${u.unit ?? ''}`.trim()}</p>)}
          </div>
        )}
        {!wasEdit && (
          <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <p className="font-bold text-text">Has this shipment arrived at your warehouse?</p>
            <div className="flex gap-2"><Button variant="secondary" block small onClick={() => onChoose('delivery_no')}>Not yet</Button><Button block small onClick={() => onChoose('delivery_yes')}>Yes, received</Button></div>
          </div>
        )}
        {missing && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-warning-bg px-3 py-2 text-sm text-warning">
            <span className="flex-1 font-semibold">Some details are blank (broker, payment days, freight or discount).</span>
            <button type="button" className="font-extrabold underline" onClick={() => onChoose('edit_missing')}>Add now</button>
            <button type="button" className="font-semibold" onClick={() => onChoose('later_missing')}>Later</button>
          </p>
        )}
        <div className="flex gap-2">
          <Button variant="secondary" block onClick={() => onChoose('add_more')}>New purchase</Button>
          <Button block onClick={() => onChoose('detail')}>View purchase</Button>
        </div>
        <details className="rounded-lg border border-border">
          <summary className="cursor-pointer px-3 py-3 font-bold text-body">More options</summary>
          <div className="flex flex-col border-t border-border p-1">
            {item('home', 'Home dashboard')}
            {item('share', 'Share PDF', 'Share may use browser download on web.')}
            {item('print', 'Print')}
            {item('email', 'Email', 'Prefills subject and details — attach the PDF from Share PDF')}
          </div>
        </details>
      </div>
    </Sheet>
  )
}
