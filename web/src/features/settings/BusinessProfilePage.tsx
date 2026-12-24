/** Port of business_profile_page.dart: GSTIN, address, phone for PO PDFs (PATCH /me/businesses/{id}/branding). */
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '@/api/client'
import { useSession } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Input, PageHeader, Textarea, toast } from '@/ui'

export function validateGstin(raw: string): string | null {
  const t = raw.trim()
  if (!t) return null
  if (t.length !== 15) return 'GSTIN must be 15 characters'
  return /^[0-9A-Z]{15}$/.test(t.toUpperCase()) ? null : 'Use letters A–Z and digits only'
}
export function validateBizPhone(raw: string): string | null {
  const t = raw.trim()
  return !t || t.replace(/\D/g, '').length >= 10 ? null : 'Enter at least 10 digits'
}

export default function BusinessProfilePage() {
  const { business, restore } = useSession()
  const [sp] = useSearchParams()
  const readOnly = sp.get('readonly') === '1' || (business?.role !== 'owner')
  const [name, setName] = useState(business?.name ?? '')
  const [gst, setGst] = useState(business?.gst_number ?? '')
  const [address, setAddress] = useState(business?.address ?? '')
  const [phone, setPhone] = useState(business?.phone ?? '')
  const [email, setEmail] = useState(business?.contact_email ?? '')
  const [title, setTitle] = useState(business?.branding_title ?? '')
  const [gstErr, setGstErr] = useState<string | null>(null)
  const [phErr, setPhErr] = useState<string | null>(null)
  const [nameErr, setNameErr] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => api(`/v1/me/businesses/${business!.id}/branding`, { method: 'PATCH', body: { name: name.trim(), branding_title: title.trim(), gst_number: gst.trim(), address: address.trim(), phone: phone.trim(), contact_email: email.trim() } }),
    onSuccess: async () => { await restore(); toast.success('Business profile saved') },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  return (
    <div data-testid="business-profile-page" className="mx-auto max-w-3xl pb-10">
      <PageHeader title="Business profile" subtitle={readOnly ? 'Read-only' : undefined} back={<BackBtn to="/settings" />} />
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); const n = name.trim() ? null : 'Registered business name cannot be empty'; const g = validateGstin(gst); const p = validateBizPhone(phone); setNameErr(n); setGstErr(g); setPhErr(p); if (!n && !g && !p) save.mutate() }}>
        <Input label="Registered business name" value={name} onChange={(e) => setName(e.target.value)} disabled={readOnly} error={nameErr ?? undefined} />
        <Input label="Order PDF header title" value={title} onChange={(e) => setTitle(e.target.value)} disabled={readOnly} />
        <Input label="GSTIN (optional)" value={gst} onChange={(e) => setGst(e.target.value.toUpperCase())} disabled={readOnly} error={gstErr ?? undefined} />
        <Textarea label="Address (optional)" value={address} onChange={(e) => setAddress(e.target.value)} disabled={readOnly} />
        <Input label="Phone (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} disabled={readOnly} inputMode="tel" error={phErr ?? undefined} />
        <Input label="Contact email (optional)" value={email} onChange={(e) => setEmail(e.target.value)} disabled={readOnly} />
        {!readOnly && <Button type="submit" block loading={save.isPending}>Save</Button>}
      </form>
    </div>
  )
}
