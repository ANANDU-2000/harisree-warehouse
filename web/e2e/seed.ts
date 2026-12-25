/** Seeds an owner + staff through the real API. Users are unique per run. */
export const API = `http://127.0.0.1:${8010 + Number(process.env.E2E_SLOT ?? 0)}`
const SEED_IP = `10.255.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`

export async function call<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const res = await fetch(API + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': SEED_IP, ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> ${res.status} ${text}`)
  return (text ? JSON.parse(text) : null) as T
}

export interface Seeded {
  businessId: string
  owner: { email: string; password: string; refresh: string; access: string }
  staff: { email: string; password: string; refresh: string; access: string }
}

type Tokens = { access_token: string; refresh_token: string }

export async function seed(): Promise<Seeded> {
  const tag = Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  const ownerEmail = `qa-owner-${tag}@example.test`
  const password = `Qa-${tag}-Pass1`
  await call('/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email: ownerEmail, username: `qaowner${tag}`, password, name: 'QA Owner' }),
  })
  const ot = await call<Tokens>('/v1/auth/login', { method: 'POST', body: JSON.stringify({ email: ownerEmail, password }) })
  await call('/v1/me/bootstrap-workspace', { method: 'POST', token: ot.access_token })
  const biz = await call<{ id: string; role: string }[]>('/v1/me/businesses', { token: ot.access_token })
  const businessId = biz[0]!.id

  const staffEmail = `qa-staff-${tag}@example.test`
  const created = await call<{ generated_password?: string | null; login_email?: string | null }>(
    `/v1/businesses/${businessId}/users`,
    {
      method: 'POST',
      token: ot.access_token,
      body: JSON.stringify({ full_name: `QA Staff ${tag}`, email: staffEmail, phone: `9${Math.floor(100000000 + Math.random() * 899999999)}`, role: 'staff', password }),
    },
  )
  const staffPassword = created.generated_password ?? password
  const loginEmail = created.login_email ?? staffEmail
  const st = await call<Tokens>('/v1/auth/login', { method: 'POST', body: JSON.stringify({ email: loginEmail, password: staffPassword }) })
  return {
    businessId,
    owner: { email: ownerEmail, password, refresh: ot.refresh_token, access: ot.access_token },
    staff: { email: loginEmail, password: staffPassword, refresh: st.refresh_token, access: st.access_token },
  }
}

/** Creates one more staff login (optionally blocked) for auth error tests. */
export async function createStaff(s: Seeded, opts: { blocked?: boolean } = {}) {
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e6)}`
  const password = `Qa-${tag}-Pass1`
  const created = await call<{ user: { id: string }; generated_password?: string | null; login_email?: string | null }>(
    `/v1/businesses/${s.businessId}/users`,
    {
      method: 'POST',
      token: s.owner.access,
      body: JSON.stringify({ full_name: `QA Staff ${tag}`, email: `qastaff${tag}@example.com`, phone: `9${Math.floor(100000000 + Math.random() * 899999999)}`, role: 'staff', password }),
    },
  )
  if (opts.blocked) {
    await call(`/v1/businesses/${s.businessId}/users/${created.user.id}`, {
      method: 'PATCH',
      token: s.owner.access,
      body: JSON.stringify({ is_blocked: true }),
    })
  }
  return { id: created.user.id, email: created.login_email ?? `qastaff${tag}@example.com`, password: created.generated_password ?? password }
}

/** An admin or a manager of the same shop, signed in. */
export async function createLead(s: Seeded, role: 'admin' | 'manager') {
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e6)}`, password = `Qa-${tag}-Pass1`, email = `qa${role}${tag}@example.com`
  const u = await call<{ generated_password?: string | null; login_email?: string | null }>(`/v1/businesses/${s.businessId}/users`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ full_name: `QA ${role}`, email, phone: `9${Math.floor(100000000 + Math.random() * 899999999)}`, role, password }) })
  const r = await call<{ access_token: string; refresh_token: string }>('/v1/auth/login', { method: 'POST', body: JSON.stringify({ email: u.login_email ?? email, password: u.generated_password ?? password }) })
  return { access: r.access_token, refresh: r.refresh_token }
}

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const daysAgo = (n: number) => {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Supplier + a bag catalog item (same shape as backend tests/test_staff_financial_redaction.py). */
export async function createSupplierAndItem(s: Seeded, supplierName: string, itemName = 'SUGAR 50KG') {
  const b = `/v1/businesses/${s.businessId}`
  const token = s.owner.access
  const sup = await call<{ id: string }>(`${b}/suppliers`, { method: 'POST', token, body: JSON.stringify({ name: supplierName, phone: '9876501234' }) })
  const cat = await call<{ id: string }>(`${b}/item-categories`, { method: 'POST', token, body: JSON.stringify({ name: `Cat ${Math.random().toString(36).slice(2, 8)}` }) })
  const types = await call<{ id: string }[]>(`${b}/item-categories/${cat.id}/category-types`, { token })
  const item = await call<{ id: string }>(`${b}/catalog-items`, {
    method: 'POST', token,
    body: JSON.stringify({ category_id: cat.id, type_id: types[0]!.id, name: itemName, default_unit: 'bag', default_kg_per_bag: 50, default_supplier_ids: [sup.id] }),
  })
  return { supplierId: sup.id, itemId: item.id, itemName }
}

export interface SeedPurchase { id: string; human_id: string; total_amount: string; derived_status: string; delivery_status: string }

export async function createPurchase(
  s: Seeded,
  ref: { supplierId: string; itemId: string; itemName: string },
  opts: { qty?: number; ageDays?: number; paymentDays?: number } = {},
): Promise<SeedPurchase> {
  return call<SeedPurchase>(`/v1/businesses/${s.businessId}/trade-purchases`, {
    method: 'POST',
    token: s.owner.access,
    body: JSON.stringify({
      supplier_id: ref.supplierId,
      purchase_date: opts.ageDays ? daysAgo(opts.ageDays) : today(),
      ...(opts.paymentDays !== undefined ? { payment_days: opts.paymentDays } : {}),
      lines: [{ catalog_item_id: ref.itemId, item_name: ref.itemName, qty: String(opts.qty ?? 5 + Math.floor(Math.random() * 400)), unit: 'bag', landing_cost: '2750', kg_per_unit: '50', landing_cost_per_kg: '55' }],
    }),
  })
}

/** Drive a purchase to 'partial' (short receipt: no auto-commit; ready for owner COMMIT STOCK). */
export async function verifyShortDelivery(s: Seeded, purchaseId: string) {
  const b = `/v1/businesses/${s.businessId}/trade-purchases/${purchaseId}`
  const p = await call<{ lines: { id: string; qty: string }[] }>(b, { token: s.owner.access })
  await call(`${b}/dispatch`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${b}/arrive`, { method: 'POST', token: s.owner.access, body: '{}' })
  const lines = p.lines.map((l) => ({ line_id: l.id, received_qty: String(Number(l.qty) - 1) }))
  return call<SeedPurchase>(`${b}/verify`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ lines }) })
}

export const getPurchase = (s: Seeded, id: string) =>
  call<SeedPurchase & { status: string; paid_amount: string; remaining: string; supplier_id: string; payment_days: number | null }>(`/v1/businesses/${s.businessId}/trade-purchases/${id}`, { token: s.owner.access })
