import { expect, test } from './fixtures'
import { call, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed(); await call(`/v1/businesses/${s.businessId}/operations/checklist/templates`, { token: s.owner.access }) })

test('owner arranges tasks; staff completes one; owner sees progress', async ({ page, browser }) => {
  const tag = Math.random().toString(36).slice(2, 6)
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/operations/owner-tasks')
  await page.getByTestId('slot-morning').getByRole('button', { name: 'Add' }).click()
  await page.getByTestId('slot-morning').getByLabel('Task label').last().fill(`Open gate ${tag}`)
  await page.getByRole('button', { name: 'Save task list for all staff' }).click()
  await expect(page.getByText('Staff task list saved')).toBeVisible()
  const ctx = await browser.newContext()
  const sp = await ctx.newPage()
  await sp.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
  await sp.goto('/staff/tasks')
  const task = sp.getByTestId('checklist-task').filter({ hasText: `Open gate ${tag}` })
  await expect(task).toHaveCount(1)
  await task.getByRole('checkbox').check()
  await expect(task.getByRole('checkbox')).toBeDisabled()
  await expect(sp.getByTestId('checklist-progress')).toContainText('complete')
  await ctx.close()
  await page.getByRole('button', { name: 'Check today' }).click()
  await expect(page.getByTestId('team-progress')).toContainText('Team progress')
})

test('usage page loads and validates empty save', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/operations/usage')
  await expect(page.getByTestId('usage-page')).toBeVisible()
  const save = page.getByRole('button', { name: 'Save usage' })
  if (await save.count()) {
    await save.click()
    await expect(page.getByText('Enter used quantity for at least one item')).toBeVisible()
  } else {
    await expect(page.getByText('Nothing to log today')).toBeVisible()
  }
})
