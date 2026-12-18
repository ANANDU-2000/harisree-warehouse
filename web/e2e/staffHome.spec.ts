import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
let a: { id: string; human_id: string }
const bp = () => `/v1/businesses/${s.businessId}/trade-purchases`

test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const ref = await createSupplierAndItem(s, `HOME TRADERS ${tag}`, `DAL ${tag} 30KG`)
  a = await createPurchase(s, ref, { qty: 6 })
  await call(`${bp()}/${a.id}/dispatch`, { method: 'POST', token: s.owner.access, body: '{}' })
})
test.beforeEach(async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
})

test('staff home shows KPIs, pending delivery card, tools and focus switch', async ({ page }) => {
  await page.goto('/staff/home')
  await expect(page.getByTestId('staff-home-page')).toBeVisible()
  await expect(page.getByTestId('staff-kpi-pending')).toContainText('1')
  await expect(page.getByTestId('staff-home-deliveries')).toContainText(a.human_id)
  await expect(page.getByTestId('staff-tool-labels')).toBeVisible()
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('radio', { name: /Purchases & delivery/ }).click()
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.getByTestId('staff-tool-labels')).toHaveCount(0)
  await page.getByTestId('staff-tool-purchases').click()
  await expect(page).toHaveURL(/\/staff\/purchase-history$/)
})

test('staff purchase history: today tab, search, filters, open detail, low stock tab', async ({ page }) => {
  await page.goto('/staff/purchase-history')
  const rows = page.getByTestId('staff-history-row')
  await expect(rows.filter({ hasText: a.human_id })).toHaveCount(1)
  await page.getByRole('button', { name: 'Delivered', exact: true }).click()
  await expect(rows.filter({ hasText: a.human_id })).toHaveCount(0)
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill('zzz-nothing')
  await expect(page.getByText('No matches')).toBeVisible()
  await page.getByRole('button', { name: 'Clear search' }).first().click()
  await rows.filter({ hasText: a.human_id }).click()
  await expect(page).toHaveURL(new RegExp(`/staff/purchase-history/${a.id}$`))
  await page.goBack()
  await page.getByRole('tab', { name: /Low stock/ }).click()
  await expect(page.getByPlaceholder('Search low stock items…')).toBeVisible()
})

test('staff activity log lists my actions by period', async ({ page }) => {
  await call(`/v1/businesses/${s.businessId}/activity-log`, { method: 'POST', token: s.staff.access, body: JSON.stringify({ action_type: 'SCAN' }) })
  await page.goto('/staff/activity')
  await expect(page.getByTestId('staff-activity-row').filter({ hasText: 'Barcode scan' }).first()).toBeVisible()
  await page.getByRole('button', { name: 'Month' }).click()
  await expect(page.getByTestId('staff-activity-list')).toBeVisible()
})

test('owner assigns a task, staff accepts and completes it', async ({ page }) => {
  const staffId = (await call<{ id: string }>('/v1/me/profile', { token: s.staff.access })).id
  await call(`/v1/businesses/${s.businessId}/staff/tasks`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ staff_id: staffId, task_type: `COUNT-${tag}` }) })
  await page.goto('/staff/tasks-board')
  const task = page.getByTestId('staff-task').filter({ hasText: `COUNT-${tag}` })
  await expect(task).toContainText('assigned')
  await task.getByRole('button', { name: 'Accept' }).click()
  await expect(task).toContainText('accepted')
  await task.getByRole('button', { name: 'Done' }).click()
  await expect(task.getByRole('button', { name: 'Done' })).toHaveCount(0)
})
