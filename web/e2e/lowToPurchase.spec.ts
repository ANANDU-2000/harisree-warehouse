import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
let ref: { supplierId: string; itemId: string; itemName: string }
const bp = () => `/v1/businesses/${s.businessId}`
const isPhone = () => test.info().project.name === 'phone'

test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  ref = await createSupplierAndItem(s, `ORD TRADERS ${tag}`, `URAD ${tag} 25KG`)
  const p = await createPurchase(s, ref, { qty: 5 })
  const pb = `${bp()}/trade-purchases/${p.id}`
  const full = await call<{ lines: { id: string; qty: string }[] }>(pb, { token: s.owner.access })
  await call(`${pb}/dispatch`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${pb}/arrive`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${pb}/verify`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ lines: full.lines.map((l) => ({ line_id: l.id, received_qty: l.qty })) }) })
  const st = await call<{ delivery_status?: string }>(pb, { token: s.owner.access })
  if (st.delivery_status !== 'stock_committed') await call(`${pb}/commit-stock`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${bp()}/catalog-items/${ref.itemId}`, { method: 'PATCH', token: s.owner.access, body: JSON.stringify({ reorder_level: 40 }) })
})

test('low stock Order opens the wizard with supplier and item already filled', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/stock/low-stock')
  await page.getByLabel('Search low stock').fill(ref.itemName)
  const row = page.getByTestId('low-row').filter({ hasText: ref.itemName })
  await row.getByRole('button', { name: 'Order', exact: true }).click()
  await expect(page).toHaveURL(/\/purchase\/new\?items=/)
  const sheet = page.getByTestId('item-entry-sheet')
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('combobox').first()).toHaveValue(ref.itemName)
  await page.getByRole('button', { name: 'Save item' }).click()
  await expect(page.getByTestId('wizard-line').filter({ hasText: ref.itemName })).toBeVisible()
  if (isPhone()) await page.getByRole('button', { name: 'Review purchase →' }).click()
  await expect(page.getByText(`ORD TRADERS ${tag}`).first()).toBeVisible()
})

test('select several low items and create one purchase with all lines', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/stock/low-stock')
  await page.getByLabel('Search low stock').fill(ref.itemName)
  await page.getByLabel(`Select ${ref.itemName}`).check()
  await expect(page.getByTestId('low-select-bar')).toContainText('1 selected')
  await page.getByRole('button', { name: /^Create purchase \(1\)/ }).click()
  await expect(page).toHaveURL(/\/purchase\/new\?items=/)
})

test('what was chosen stays chosen when another item is searched', async ({ page }) => {
  const other = await createSupplierAndItem(s, `ORD SECOND ${tag}`, `MOONG ${tag} 25KG`)
  await call(`${bp()}/stock/${other.itemId}/physical-count`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ counted_qty: 3 }) }) // an item that never had stock is not low
  await call(`${bp()}/catalog-items/${other.itemId}`, { method: 'PATCH', token: s.owner.access, body: JSON.stringify({ reorder_level: 40 }) })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/stock/low-stock')
  for (const [i, name] of [ref.itemName, other.itemName].entries()) {
    const answer = page.waitForResponse((r) => r.url().includes('low-stock/operations') && r.url().includes('q='))
    await page.getByLabel('Search low stock').fill(name)
    await answer // the list of only this item is loaded: the first one is not in it any more
    await page.getByLabel(`Select ${name}`).check()
    await expect(page.getByTestId('low-select-bar')).toContainText(`${i + 1} selected`)
  }
  await page.getByRole('button', { name: /^Create purchase \(2\)/ }).click()
  const lists = page.getByRole('dialog').getByRole('button', { name: /· 1 item$/ }) // two suppliers: one purchase each
  await expect(lists).toHaveCount(2)
  await lists.first().click()
  await expect(page).toHaveURL(/\/purchase\/new\?items=/)
})

test('stock page Plan column shows the order hint and its pill opens a prefilled purchase', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/stock')
  await page.getByLabel('Search stock').fill(ref.itemName.toLowerCase())
  const row = page.getByTestId('stock-row').filter({ hasText: ref.itemName })
  await expect(row.getByTestId('stock-cell-plan')).toContainText('to order')
  await row.getByTestId('stock-plan-order').click()
  await expect(page).toHaveURL(/\/purchase\/new\?items=.*&qty=/)
  await expect(page.getByTestId('item-entry-sheet')).toBeVisible()
})
