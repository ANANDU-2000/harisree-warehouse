/** Every role: a low count reaches everyone at once, and each role sees only the stock buttons it may use. */
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'
import { expect, test } from './fixtures'

type User = { refresh: string; access: string }
type Role = 'owner' | 'admin' | 'manager' | 'staff'
let s: Seeded
let users: Record<Role, User>
let b: string

async function addUser(role: 'admin' | 'manager'): Promise<User> {
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e6)}`
  const password = `Qa-${tag}-Pass1`
  const u = await call<{ generated_password?: string | null; login_email?: string | null }>(`${b}/users`, {
    method: 'POST', token: s.owner.access,
    body: JSON.stringify({ full_name: `QA ${role}`, email: `qa${role}${tag}@example.com`, phone: `9${Math.floor(100000000 + Math.random() * 899999999)}`, role, password }),
  })
  const t = await call<{ access_token: string; refresh_token: string }>('/v1/auth/login', { method: 'POST', body: JSON.stringify({ email: u.login_email ?? `qa${role}${tag}@example.com`, password: u.generated_password ?? password }) })
  return { refresh: t.refresh_token, access: t.access_token }
}

test.beforeAll(async () => {
  s = await seed()
  b = `/v1/businesses/${s.businessId}`
  users = { owner: s.owner, staff: s.staff, admin: await addUser('admin'), manager: await addUser('manager') }
})

/** 50 bags received, reorder level 30. */
async function stocked(name: string) {
  const ref = await createSupplierAndItem(s, `SUP ${name}`, name)
  const p = await createPurchase(s, ref, { qty: 50 })
  await call(`${b}/trade-purchases/${p.id}/receive`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ lines: [] }) })
  await call(`${b}/catalog-items/${ref.itemId}`, { method: 'PATCH', token: s.owner.access, body: JSON.stringify({ reorder_level: 30 }) })
  return ref
}

for (const role of ['owner', 'admin', 'manager', 'staff'] as Role[]) {
  test(`${role}: hears about a low count at once, with what to order, and sees only allowed stock buttons`, async ({ page }) => {
    const name = `RICE ${role.toUpperCase()} ${Date.now().toString(36)}`.toUpperCase()
    const ref = await stocked(name)
    await page.addInitScript((t) => { if (!localStorage.getItem('hx.refresh')) localStorage.setItem('hx.refresh', t) }, users[role].refresh)
    await page.goto(role === 'staff' ? '/staff/stock' : '/stock')
    await page.getByLabel('Search stock').fill(name)
    const row = page.getByTestId('stock-row')
    await expect(row).toHaveCount(1)
    await expect(row.getByTestId('stock-cell-system')).toHaveText('50')
    await expect(row.getByRole('button', { name: /^Change System/ })).toHaveCount(role === 'staff' ? 0 : 1)
    await expect(row.getByRole('button', { name: /^Change Physical/ })).toHaveCount(1)

    // Staff count 12 on another phone.
    await call(`${b}/stock/${ref.itemId}/physical-count`, { method: 'POST', token: s.staff.access, body: JSON.stringify({ counted_qty: 12 }) })
    const mine = await call<{ items?: { title: string; body: string }[] } | { title: string; body: string }[]>(`${b}/notifications?limit=50`, { token: users[role].access })
    const alert = (Array.isArray(mine) ? mine : mine.items ?? []).filter((n) => n.title === `Low stock: ${name}`)
    expect(alert).toHaveLength(1)
    expect(alert[0]!.body).toMatch(/12 bag left\. Reorder level 30\. Order 18 bag or more\./i)

    // This screen follows by itself, no reload.
    await expect(row.getByTestId('stock-cell-hand')).toHaveText('12', { timeout: 20_000 })
    await expect(row.getByTestId('stock-cell-diff')).toContainText('38')
    await expect(row.getByTestId('stock-cell-plan')).toContainText('18')
    await expect(row.getByTestId('stock-plan-order')).toHaveCount(role === 'staff' ? 0 : 1)
    if (role === 'staff') {
      await row.getByTestId('stock-row-name').click()
      const card = page.getByTestId('item-stock-card')
      await expect(card.getByTestId('card-system')).toContainText('50')
      await expect(card.getByRole('button', { name: /Edit (System|Reorder)/ })).toHaveCount(0)
      await expect(card).not.toContainText('₹')
    } else {
      await row.getByTestId('stock-plan-order').click()
      await expect(page).toHaveURL(/purchase\/new\?items=.*qty=18/)
    }

    // Home shows the shelf and the purchased stock in bags and kg.
    await page.goto(role === 'staff' ? '/staff/home' : '/home')
    const t = await call<Record<string, number>>(`${b}/stock/inventory-summary`, { token: users[role].access })
    const n = (v: number) => Math.round(v).toLocaleString('en-IN')
    await expect(page.getByTestId('home-physical')).toContainText('Warehouse stock')
    for (const u of ['bags', 'boxes', 'tins', 'kg']) {
      await expect(page.getByTestId('home-physical')).toContainText(`${n(t[`physical_${u}`]!)} ${u}`)
      await expect(page.getByTestId('home-system')).toContainText(`${n(t[`system_${u}`]!)} ${u}`)
    }
    expect(t.system_bags! - t.physical_bags!).toBeGreaterThanOrEqual(38)
    if (role === 'staff') expect(t.total_value_inr).toBe(0)
  })
}
