/** Ports of supplier_create_simple.dart / supplier_create_wizard_page.dart (core fields) and broker_wizard_page.dart. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useBusinessId } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, FieldPair, Input, PageHeader, Sheet, Textarea, toast } from '@/ui'
import { BackBtn } from './BackBtn'
import { contactKeys, createBroker, createSupplier, updateBroker, updateSupplier, type Obj } from './contactsApi'

const s = (v: unknown) => (v == null ? '' : String(v))

export function validateSupplierName(v: string): string | null {
  const t = v.trim()
  if (!t) return 'Supplier name is required'
  if (t.length < 2) return 'Name must be at least 2 characters'
  if (t.length > 255) return 'Name is too long (255 letters at most)'
  return null
}
export function validateCommission(raw: string): string | null {
  const t = raw.trim()
  return t && !Number.isFinite(Number(t)) ? 'Enter a valid number' : null
}

export function SupplierFields({ initial, onDone, submitLabel }: { initial?: Obj; onDone: (saved: Obj) => void; submitLabel: string }) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const [name, setName] = useState(s(initial?.name))
  const [phone, setPhone] = useState(s(initial?.phone))
  const [place, setPlace] = useState(s(initial?.location))
  const [gst, setGst] = useState(s(initial?.gst_number))
  const [address, setAddress] = useState(s(initial?.address))
  const [err, setErr] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), phone: phone.trim(), location: place.trim(), gst_number: gst.trim(), address: address.trim() }
      return initial?.id ? updateSupplier(bid, s(initial.id), body) : createSupplier(bid, body)
    },
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: contactKeys.all(bid) }); toast.success('Supplier saved.'); onDone(r) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  return (
    <form className="form-grid" onSubmit={(e) => { e.preventDefault(); const m = validateSupplierName(name); setErr(m); if (!m) save.mutate() }}>
      <Input label="Supplier Name *" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g., Suraj Rice Traders" error={err ?? undefined} />
      <FieldPair>
        <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
        <Input label="Place" value={place} onChange={(e) => setPlace(e.target.value)} />
      </FieldPair>
      <Input label="GST number" value={gst} onChange={(e) => setGst(e.target.value)} />
      <Textarea label="Address" value={address} onChange={(e) => setAddress(e.target.value)} />
      <Button type="submit" block loading={save.isPending}>{submitLabel}</Button>
    </form>
  )
}

export function BrokerFields({ initial, onDone, submitLabel }: { initial?: Obj; onDone: (saved: Obj) => void; submitLabel: string }) {
  const bid = useBusinessId()
  const qc = useQueryClient()
  const [name, setName] = useState(s(initial?.name))
  const [phone, setPhone] = useState(s(initial?.phone))
  const [place, setPlace] = useState(s(initial?.location))
  const [notes, setNotes] = useState(s(initial?.notes))
  const [type, setType] = useState<'percent' | 'flat'>(s(initial?.commission_type) === 'flat' ? 'flat' : 'percent')
  const [comm, setComm] = useState(initial?.commission_value == null ? '' : s(initial.commission_value))
  const [nameErr, setNameErr] = useState<string | null>(null)
  const [commErr, setCommErr] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => {
      const cv = Number(comm.trim())
      const body: Obj = { name: name.trim(), phone: phone.trim(), location: place.trim(), notes: notes.trim(), commission_type: type, ...(comm.trim() && Number.isFinite(cv) ? { commission_value: cv } : {}) }
      return initial?.id ? updateBroker(bid, s(initial.id), body) : createBroker(bid, body)
    },
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: contactKeys.all(bid) }); toast.success('Broker saved.'); onDone(r) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  return (
    <form className="form-grid" onSubmit={(e) => {
      e.preventDefault()
      const n = name.trim() ? (name.trim().length < 2 ? 'Name must be at least 2 characters' : null) : 'Broker name is required'
      const c = validateCommission(comm)
      setNameErr(n); setCommErr(c)
      if (!n && !c) save.mutate()
    }}>
      <Input label="Broker Name *" value={name} onChange={(e) => setName(e.target.value)} error={nameErr ?? undefined} />
      <FieldPair>
        <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
        <Input label="Place" value={place} onChange={(e) => setPlace(e.target.value)} />
      </FieldPair>
      <div className="form-field flex gap-2 self-end" role="group" aria-label="Commission type">
        {(['percent', 'flat'] as const).map((t) => (
          <button type="button" key={t} aria-pressed={type === t} onClick={() => setType(t)} className={`min-h-11 flex-1 rounded-lg border px-3 font-semibold ${type === t ? 'border-primary bg-primary-soft text-primary' : 'border-border'}`}>{t === 'percent' ? '% of deal' : '₹ Fixed'}</button>
        ))}
      </div>
      <Input label={type === 'percent' ? 'Commission (%)' : 'Commission (₹)'} value={comm} onChange={(e) => setComm(e.target.value)} inputMode="decimal" error={commErr ?? undefined} />
      <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <Button type="submit" block loading={save.isPending}>{submitLabel}</Button>
    </form>
  )
}

export function SupplierCreatePage() {
  const nav = useNavigate()
  return (<div data-testid="supplier-create-page"><PageHeader title="New Supplier" back={<BackBtn />} /><SupplierFields submitLabel="Save supplier" onDone={(r) => nav(r.id ? `/supplier/${s(r.id)}` : '/contacts', { replace: true })} /></div>)
}
export function BrokerCreatePage() {
  const nav = useNavigate()
  return (<div data-testid="broker-create-page"><PageHeader title="New Broker" back={<BackBtn />} /><BrokerFields submitLabel="Save broker" onDone={(r) => nav(r.id ? `/broker/${s(r.id)}` : '/contacts?tab=brokers', { replace: true })} /></div>)
}
export function EditSheet({ kind, item, open, onClose }: { kind: 'supplier' | 'broker'; item: Obj; open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={kind === 'supplier' ? 'Edit supplier' : 'Edit broker'} size="full">
      {kind === 'supplier' ? <SupplierFields initial={item} submitLabel="Save changes" onDone={onClose} /> : <BrokerFields initial={item} submitLabel="Save changes" onDone={onClose} />}
    </Sheet>
  )
}
