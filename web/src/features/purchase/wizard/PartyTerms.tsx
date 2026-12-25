/**
 * Port of wizard/purchase_party_step.dart + wizard/purchase_terms_only_step.dart,
 * plus contacts/supplier_create_simple.dart and the quick broker form (broker_wizard_page.dart step 1).
 */
import { clsx } from 'clsx'
import { useState } from 'react'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Input, Select, Sheet, formatDate } from '@/ui'
import type { Row } from '../api'
import {
  BROKER_FIGURE_OPTIONS, CM_PERCENT, brokerFigureBasisLineHint, clampFigureMode, parseDec, setCommissionMode, setCommissionText,
  suggestedBrokerFigureMode, type PurchaseDraft,
} from '../domain/purchaseDraft'
import { createBroker, createSupplier } from '../wizardApi'
import { SearchPick, type PickItem } from './SearchPick'
import { setDraft, useDraft } from './store'

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const supplierLabel = (m: Row) => {
  for (const k of ['name', 'legal_name', 'display_name', 'company_name', 'trading_name']) { const v = String(m[k] ?? '').trim(); if (v) return v }
  return String(m.id ?? '')
}

export interface PartyStepProps {
  isEdit: boolean
  humanId: string | null
  loadedStatus: { derived: string; remaining: number } | null
  suppliers: { rows: Row[]; loading: boolean; error: boolean; reload: () => void }
  brokers: { rows: Row[]; loading: boolean; error: boolean; reload: () => void }
  lastPurchaseById: Map<string, Date>
  supplierError: string | null
  brokerError: string | null
  onSupplierPick: (id: string, label: string) => void
  onSupplierClear: () => void
  onBrokerPick: (id: string, label: string) => void
  onChanged: () => void
}

export function PartyStep(p: PartyStepProps) {
  const d = useDraft((x) => x)
  const [newSupplier, setNewSupplier] = useState(false)
  const [newBroker, setNewBroker] = useState(false)
  const cutoff = Date.now() - 30 * 86400_000
  const supplierItems: PickItem[] = [...p.suppliers.rows]
    .filter((m) => String(m.id ?? m.supplier_id ?? '').trim())
    .sort((a, b) => {
      const da = p.lastPurchaseById.get(String(a.id)), db = p.lastPurchaseById.get(String(b.id))
      const ta = da && da.getTime() >= cutoff ? 0 : 1, tb = db && db.getTime() >= cutoff ? 0 : 1
      if (ta !== tb) return ta - tb
      if (da && db) return db.getTime() - da.getTime()
      if (da) return -1
      if (db) return 1
      return supplierLabel(a).toLowerCase().localeCompare(supplierLabel(b).toLowerCase())
    })
    .map((m) => {
      const last = p.lastPurchaseById.get(String(m.id))
      const sub = last && last.getTime() >= cutoff ? `Last: ${formatDate(ymd(last))}` : String(m.phone ?? '').trim() || String(m.gst_number ?? '').trim()
      return { id: String(m.id ?? m.supplier_id), label: supplierLabel(m), subtitle: sub || undefined }
    })
  const brokerItems: PickItem[] = p.brokers.rows
    .filter((m) => String(m.id ?? m.broker_id ?? '').trim())
    .map((m) => ({ id: String(m.id ?? m.broker_id), label: String(m.name ?? '').trim() || String(m.id) }))
  const listStatus = (l: PartyStepProps['suppliers'], noun: string) =>
    l.loading ? <p className="text-sm text-muted">{`Loading ${noun}s…`}</p>
      : l.error ? <p className="text-sm text-error">{`Could not load ${noun}s.`} <button type="button" className="font-bold text-primary" onClick={l.reload}>Retry</button></p>
      : !l.rows.length ? <p className="text-sm text-muted">{`No ${noun}s loaded yet. `}<button type="button" className="font-bold text-primary" onClick={l.reload}>{`Reload ${noun}s`}</button></p>
      : undefined
  return (
    <section className="flex flex-col gap-4" aria-label="Party">
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <p className="text-sm font-semibold text-muted">No.</p>
          <p className="text-lg font-bold text-text" data-testid="wizard-human-id">{p.isEdit ? (p.humanId ?? '—') : (p.humanId ?? 'Auto')}</p>
          {p.isEdit && p.loadedStatus && <p className="text-sm text-body">{`Payment: ${p.loadedStatus.derived} · Bal ₹${p.loadedStatus.remaining.toFixed(2)}`}</p>}
        </div>
        <div className="min-w-44 flex-1 tablet:max-w-60">
          <Input label="Invoice date" type="date" value={ymd(d.purchaseDate)}
            onChange={(e) => { const [y, m, dd] = e.target.value.split('-').map(Number); if (y && m && dd) { setDraft((x) => ({ ...x, purchaseDate: new Date(y, m - 1, dd) })); p.onChanged() } }} />
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-[3fr_2fr]">
        <SearchPick label="Supplier" required placeholder="Search supplier by name…" items={supplierItems} value={d.supplierName ?? ''} testId="supplier-field"
          onPick={(it) => p.onSupplierPick(it.id, it.label)} onClear={p.onSupplierClear} error={p.supplierError}
          action={{ label: 'New supplier…', onClick: () => setNewSupplier(true) }} status={listStatus(p.suppliers, 'supplier')} />
        <SearchPick label="Broker (optional)" placeholder="Search broker by name…" items={brokerItems} value={d.brokerName ?? ''} testId="broker-field"
          onPick={(it) => p.onBrokerPick(it.id, it.label)} error={p.brokerError}
          onClear={() => { setDraft((x) => ({ ...x, brokerId: null, brokerName: null, brokerIdFromSupplier: null })); p.onChanged() }}
          action={{ label: 'New broker…', onClick: () => setNewBroker(true) }} status={listStatus(p.brokers, 'broker')} />
      </div>
      <SupplierCreateSheet open={newSupplier} onClose={() => setNewSupplier(false)} onSaved={(r) => { setNewSupplier(false); p.suppliers.reload(); p.onSupplierPick(String(r.id), String(r.name ?? 'Supplier')) }} />
      <BrokerCreateSheet open={newBroker} onClose={() => setNewBroker(false)} onSaved={(r) => { setNewBroker(false); p.brokers.reload(); p.onBrokerPick(String(r.id), String(r.name ?? 'Broker')) }} />
    </section>
  )
}

/** purchase_terms_only_step.dart */
export function TermsStep({ onChanged, compact }: { onChanged: () => void; compact?: boolean }) {
  const d = useDraft((x) => x)
  const [payText, setPayText] = useState(d.paymentDays?.toString() ?? '')
  const [discText, setDiscText] = useState(d.headerDiscountPercent?.toString() ?? '')
  const [commText, setCommText] = useState((d.commissionMode === CM_PERCENT ? d.commissionPercent : d.commissionMoney)?.toString() ?? '')
  // External changes (supplier/broker defaults, restore) re-seed the text fields.
  const sig = `${d.supplierId}|${d.brokerId}|${d.paymentDays}|${d.headerDiscountPercent}|${d.commissionMode}|${d.commissionPercent}|${d.commissionMoney}`
  const [lastSig, setLastSig] = useState(sig)
  if (sig !== lastSig) {
    setLastSig(sig)
    if (parseDec(payText) !== d.paymentDays) setPayText(d.paymentDays?.toString() ?? '')
    if (parseDec(discText) !== d.headerDiscountPercent) setDiscText(d.headerDiscountPercent?.toString() ?? '')
    const cv = d.commissionMode === CM_PERCENT ? d.commissionPercent : d.commissionMoney
    if (parseDec(commText) !== cv) setCommText(cv?.toString() ?? '')
  }
  const hasBroker = !!d.brokerId?.trim()
  const due = (() => {
    const n = Number.parseInt(payText.trim(), 10)
    if (!payText.trim() || Number.isNaN(n)) return null
    const x = new Date(d.purchaseDate); x.setDate(x.getDate() + n)
    return `Due: ${formatDate(ymd(x))}`
  })()
  const figure = d.commissionMode !== CM_PERCENT
  const coerced = figure ? clampFigureMode(d.commissionMode, d.lines) : d.commissionMode
  if (figure && coerced !== d.commissionMode) queueMicrotask(() => setDraft((x) => setCommissionMode(x, coerced)))
  const hint = figure ? brokerFigureBasisLineHint(d.lines, coerced) : null
  return (
    <section className="flex flex-col gap-4" aria-label="Terms">
      {!compact && <h2 className="text-[13px] font-bold tracking-wide text-muted uppercase">Terms &amp; charges</h2>}
      {!d.supplierId ? <p className="text-sm text-muted">Pick a supplier to fill these in. You can still edit them.</p>
        : d.supplierName ? <p className="text-sm text-muted">{`Defaults from ${d.supplierName}`}</p> : null}
      <div className="grid grid-cols-2 gap-3 tablet:grid-cols-4">
        <Input label="Payment days" inputMode="numeric" value={payText} hint={due ?? undefined}
          onChange={(e) => { const digits = e.target.value.replace(/\D/g, '').slice(0, 4), n = digits ? Math.min(3650, Number(digits)) : null /* ten years, as the server */; setPayText(n?.toString() ?? ''); setDraft((x) => ({ ...x, paymentDays: n })); onChanged() }} />
        <Input label="Discount %" inputMode="decimal" value={discText}
          onChange={(e) => { const t = e.target.value; setDiscText(t); setDraft((x) => ({ ...x, headerDiscountPercent: t.trim() ? parseDec(t) : null })); onChanged() }} />
        <div className="col-span-2">
          <Input label="Narration / ref (optional)" value={d.invoiceNumber ?? ''} maxLength={64}
            onChange={(e) => { const t = e.target.value; setDraft((x) => ({ ...x, invoiceNumber: t.trim() ? t : null })); onChanged() }} />
        </div>
      </div>
      {hasBroker && (
        <div className="flex flex-col gap-3 rounded-md border border-border p-4" data-testid="broker-commission">
          <p className="font-bold text-text">Broker commission</p>
          <div role="group" aria-label="Commission type" className="flex gap-2">
            {[[CM_PERCENT, 'Commission %'], ['_figure', 'Fixed ₹']].map(([v, l]) => {
              const sel = v === CM_PERCENT ? !figure : figure
              return (
                <button key={v} type="button" aria-pressed={sel}
                  onClick={() => { setDraft((x) => setCommissionMode(x, v === CM_PERCENT ? CM_PERCENT : suggestedBrokerFigureMode(x.lines))); onChanged() }}
                  className={clsx('h-11 flex-1 rounded-full border font-bold', sel ? 'border-primary bg-primary-soft text-primary' : 'border-border')}>{l}</button>
              )
            })}
          </div>
          {!figure ? (
            <>
              <p className="text-sm text-muted">% of each line ₹ total after purchase discount. For ₹ per kg / bag / tin, switch to Fixed ₹.</p>
              <Input label="Commission %" inputMode="decimal" value={commText} suffix={<span className="px-3 text-muted">%</span>}
                onChange={(e) => { setCommText(e.target.value); setDraft((x) => setCommissionText(x, e.target.value)); onChanged() }} />
            </>
          ) : (
            <>
              <p className="text-sm text-muted">Choose what the ₹ amount multiplies by. You can set this before adding items; hints update after lines exist.</p>
              <Input label="Amount (₹)" inputMode="decimal" value={commText}
                onChange={(e) => { setCommText(e.target.value); setDraft((x) => setCommissionText(x, e.target.value)); onChanged() }} />
              <Select label="Commission applies to" value={coerced} options={BROKER_FIGURE_OPTIONS.map(([v, l]) => ({ value: v, label: l }))}
                onChange={(e) => { setDraft((x) => setCommissionMode(x, e.target.value)); onChanged() }} hint={hint ?? undefined} />
            </>
          )}
        </div>
      )}
    </section>
  )
}
export const hasTermsDefaults = (d: PurchaseDraft) => d.paymentDays != null || d.headerDiscountPercent != null

/** contacts/presentation/supplier_create_simple.dart */
function SupplierCreateSheet({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (r: Row) => void }) {
  const bid = useBusinessId()
  const [f, setF] = useState({ name: '', phone: '', place: '', gst: '', address: '' })
  const [more, setMore] = useState(false)
  const [errs, setErrs] = useState<Record<string, string | undefined>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    const e: Record<string, string | undefined> = {}
    const n = f.name.trim()
    e.name = !n ? 'Supplier name is required' : n.length < 2 ? 'Name must be at least 2 characters' : n.length > 255 ? 'Name is too long (255 letters at most)' : undefined
    const digits = f.phone.replace(/\D/g, '')
    e.phone = f.phone.trim() && digits.length < 10 ? 'Phone must be at least 10 digits' : undefined
    e.place = f.place.trim() ? undefined : 'Place is required'
    setErrs(e)
    if (Object.values(e).some(Boolean)) return
    setBusy(true); setError(null)
    try {
      const r = await createSupplier(bid, { name: n, phone: f.phone.trim() || undefined, location: f.place.trim(), gstNumber: f.gst.trim() || undefined, address: f.address.trim() || undefined })
      setF({ name: '', phone: '', place: '', gst: '', address: '' })
      onSaved(r)
    } catch (x) { setError(friendlyApiError(x)) } finally { setBusy(false) }
  }
  return (
    <Sheet open={open} onClose={onClose} title="New supplier" size="full" footer={<Button block loading={busy} onClick={() => void save()}>Save supplier</Button>}>
      <div className="flex flex-col gap-4">
        <Input label="Supplier name" required placeholder="e.g., Suraj Rice Traders" value={f.name} error={errs.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Input label="Phone (optional)" inputMode="tel" placeholder="+91 98765 43210" value={f.phone} error={errs.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <Input label="Place" required placeholder="e.g., Bangalore" value={f.place} error={errs.place} onChange={(e) => setF({ ...f, place: e.target.value })} />
        <button type="button" className="self-start font-bold text-primary" aria-expanded={more} onClick={() => setMore((m) => !m)}>Add more details (optional)</button>
        {more && (
          <>
            <Input label="GST Number" placeholder="27AABCT1234H1Z0" value={f.gst} onChange={(e) => setF({ ...f, gst: e.target.value })} />
            <Input label="Full Address" placeholder="Street, City, State, Pincode" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
          </>
        )}
        {error && <p role="alert" className="text-error">{error}</p>}
      </div>
    </Sheet>
  )
}

/** broker_wizard_page.dart (details + deal terms; supplier/item scope stays on the full broker screen). */
function BrokerCreateSheet({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (r: Row) => void }) {
  const bid = useBusinessId()
  const blank = { name: '', phone: '', location: '', notes: '', type: 'percent' as 'percent' | 'flat', value: '', days: '', disc: '', delivered: '', billty: '', freight: '' as '' | 'included' | 'separate' }
  const [f, setF] = useState(blank)
  const [nameErr, setNameErr] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    if (!f.name.trim()) { setNameErr('Broker name is required'); return }
    setBusy(true); setError(null)
    try {
      const days = Number.parseInt(f.days, 10)
      const r = await createBroker(bid, {
        name: f.name.trim(), phone: f.phone.trim() || undefined, location: f.location.trim() || undefined, notes: f.notes.trim() || undefined,
        commissionType: f.type, commissionValue: f.value.trim() || undefined, defaultPaymentDays: Number.isNaN(days) ? undefined : days,
        defaultDiscount: f.disc.trim() || undefined, defaultDeliveredRate: f.delivered.trim() || undefined, defaultBilltyRate: f.billty.trim() || undefined,
        freightType: f.freight || undefined,
      })
      setF(blank)
      onSaved(r)
    } catch (x) { setError(friendlyApiError(x)) } finally { setBusy(false) }
  }
  const seg = (sel: boolean) => clsx('h-11 flex-1 rounded-full border font-bold', sel ? 'border-primary bg-primary-soft text-primary' : 'border-border')
  return (
    <Sheet open={open} onClose={onClose} title="New broker" size="full" footer={<Button block loading={busy} onClick={() => void save()}>Save broker</Button>}>
      <div className="flex flex-col gap-4">
        <Input label="Broker name" required value={f.name} error={nameErr} onChange={(e) => { setF({ ...f, name: e.target.value }); setNameErr(undefined) }} />
        <Input label="Phone (optional)" inputMode="tel" maxLength={15} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <Input label="Location (optional)" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
        <Input label="Notes (optional)" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        <div role="group" aria-label="Commission type" className="flex gap-2">
          <button type="button" aria-pressed={f.type === 'percent'} className={seg(f.type === 'percent')} onClick={() => setF({ ...f, type: 'percent' })}>Percentage %</button>
          <button type="button" aria-pressed={f.type === 'flat'} className={seg(f.type === 'flat')} onClick={() => setF({ ...f, type: 'flat' })}>Fixed ₹</button>
        </div>
        <Input label={f.type === 'percent' ? 'Commission %' : 'Commission ₹'} inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} />
        <div className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
          <Input label="Payment days" inputMode="numeric" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} />
          <Input label="Discount %" inputMode="decimal" value={f.disc} onChange={(e) => setF({ ...f, disc: e.target.value })} />
          <Input label="Delivered rate ₹" inputMode="decimal" value={f.delivered} onChange={(e) => setF({ ...f, delivered: e.target.value })} />
          <Input label="Billty rate ₹" inputMode="decimal" value={f.billty} onChange={(e) => setF({ ...f, billty: e.target.value })} />
        </div>
        <p className="font-semibold text-text">Freight handling</p>
        <div role="group" aria-label="Freight handling" className="flex gap-2">
          <button type="button" aria-pressed={f.freight === 'included'} className={seg(f.freight === 'included')} onClick={() => setF({ ...f, freight: 'included' })}>Included</button>
          <button type="button" aria-pressed={f.freight === 'separate'} className={seg(f.freight === 'separate')} onClick={() => setF({ ...f, freight: 'separate' })}>Separate</button>
        </div>
        {error && <p role="alert" className="text-error">{error}</p>}
      </div>
    </Sheet>
  )
}
