import { expect, test } from './fixtures'
import { call, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

test('staff can add an item from the gallery and edit it (server allows it)', async ({ page }) => {
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const b = `/v1/businesses/${s.businessId}`
  const cat = await call<{ id: string }>(`${b}/item-categories`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ name: `StaffCat ${tag}` }) })
  const types = await call<{ id: string }[]>(`${b}/item-categories/${cat.id}/category-types`, { token: s.owner.access })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
  await page.goto('/staff/items')
  await page.getByRole('button', { name: 'Add item' }).click()
  await expect(page).toHaveURL(/\/catalog\/item\/create/)
  await page.goto(`/catalog/item/create?typeId=${types[0]!.id}`)
  await page.getByLabel('Item name *').fill(`STAFFITEM ${tag} 50KG`)
  await page.getByRole('button', { name: 'Create item' }).click()
  await expect(page).toHaveURL(/\/catalog\/item\/[0-9a-f-]{36}$/)
  const url = page.url()
  await page.goto(`${url}/edit`)
  await page.getByLabel('Item name').fill(`STAFFITEM ${tag} 50KG EDITED`)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(`STAFFITEM ${tag} 50KG EDITED`).first()).toBeVisible()
})
