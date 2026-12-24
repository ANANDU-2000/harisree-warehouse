/** Waiting for you: what an outside AI tool prepared opens as the filled form, and only a tap on Save makes it real. */
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

/** What Claude would send. */
async function ask(tool: string, args: Record<string, unknown>) {
  const r = await call<{ result: { isError: boolean; content: { text: string }[] } }>('/mcp', { method: 'POST', token: s.owner.access, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) })
  expect(r.result.isError, r.result.content[0]!.text).toBe(false)
}
const count = async () => (await call<unknown[]>(`/v1/businesses/${s.businessId}/trade-purchases`, { token: s.owner.access })).length
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

test('a purchase, a new supplier and a count wait; Save, change and Reject', async ({ page }) => {
  const shot = async (name: string) => { await page.screenshot({ path: `test-results/waiting-${name}-${test.info().project.name}.png` }) }
  const tag = String(Date.now()).slice(-6)
  await createSupplierAndItem(s, `Suraj ${tag}`, `SUGAR ${tag} 50KG`)
  const bills = await count()
  await ask('create_purchase', { supplier: `Suraj ${tag}`, lines: [{ item: `SUGAR ${tag} 50KG`, qty: 20, unit: 'bag', rate: 2100, rate_basis: 'per_bag', selling_rate: 2200, selling_rate_basis: 'per_bag' }] })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/home')
  await expect(page.getByTestId('waiting-banner')).toContainText('Waiting for you')
  await fits(page)
  await shot('home')

  // The purchase: the filled form, a quantity changed by hand, a double tap makes one bill.
  await page.getByTestId('waiting-banner').click()
  const form = page.getByTestId('purchase-card')
  await expect(form).toContainText('20 bags')
  await expect(page.getByTestId('waiting-open')).toContainText('Nothing is saved until you tap Save')
  await fits(page)
  await shot('purchase')
  expect(await count()).toBe(bills)
  await form.getByRole('button', { name: 'Save', exact: true }).dblclick()
  await expect(page.getByTestId('waiting-done')).toContainText('Saved')
  expect(await count()).toBe(bills + 1)
  await page.getByRole('link', { name: 'Open it' }).click()
  await expect(page.getByTestId('purchase-detail')).toBeVisible()

  // Two more: the list, the badge in Settings, Reject and Save.
  await ask('create_supplier', { name: `Kochi House ${tag}`, place: 'Kochi' })
  await ask('create_broker', { name: `Broker ${tag}` })
  await page.goto('/notifications')
  await expect(page.getByTestId('waiting-banner')).toContainText('2')
  await expect(page.getByText('AI tool prepared a new supplier')).toBeVisible()
  await page.goto('/waiting')
  await expect(page.getByTestId('waiting-row')).toHaveCount(2)
  await expect(page.getByTestId('waiting-saved')).toContainText('through AI tool')
  await fits(page)
  await shot('list')
  await page.getByTestId('waiting-row').filter({ hasText: 'Broker' }).click()
  await page.getByRole('button', { name: 'Reject' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Reject' }).click()
  await expect(page.getByTestId('waiting-row')).toHaveCount(1)
  await page.getByTestId('waiting-row').click()
  await page.getByTestId('change-place').fill('Aluva')
  await expect(page.getByTestId('change-card-save')).toBeEnabled()
  await shot('supplier')
  await page.getByTestId('change-card-save').click()
  await expect(page.getByTestId('waiting-done')).toBeVisible()
  const made = (await call<{ name: string; location: string }[]>(`/v1/businesses/${s.businessId}/suppliers`, { token: s.owner.access })).find((x) => x.name === `Kochi House ${tag}`)
  expect(made?.location).toBe('Aluva')
  await page.getByRole('button', { name: 'Back to the list' }).click()
  await expect(page.getByText('Nothing is waiting')).toBeVisible()
})

test('saved on another phone in between: told, not saved twice', async ({ page }) => {
  const tag = String(Date.now()).slice(-6)
  await ask('create_supplier', { name: `Twice ${tag}`, place: 'Kochi' })
  const row = (await call<{ id: string }[]>(`/v1/businesses/${s.businessId}/agent/pending`, { token: s.owner.access }))[0]!
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(`/waiting?open=${row.id}`)
  await expect(page.getByTestId('change-card-save')).toBeEnabled()
  const open = await call<{ card: { values: unknown } }>(`/v1/businesses/${s.businessId}/agent/pending/${row.id}`, { token: s.owner.access })
  await call(`/v1/businesses/${s.businessId}/agent/pending/${row.id}/save`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ draft: open.card.values }) })
  await page.getByTestId('change-card-save').click()
  await expect(page.getByTestId('change-card-error')).toContainText('already saved')
  await page.reload()
  await expect(page.getByText('This is done')).toBeVisible()
})
