/** Settings, AI usage and keys: the owner adds a key, tests it, changes a model, removes the key. Google itself is played by the test. */
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { seed, type Seeded } from './seed'

let s: Seeded
const as = (page: Page, who: 'owner' | 'staff') => page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s[who].refresh)
test.beforeAll(async () => { s = await seed() })

test('owner adds, tests, changes and removes', async ({ page }, info) => {
  let key: string | null = null, live = 'gemini-4-live'
  const state = () => ({
    keys: [{ name: 'gemini', set: key ? 'here' : null, last4: key?.slice(-4) ?? null }, { name: 'groq', set: null, last4: null }, { name: 'openrouter', set: null, last4: null }],
    models: [{ part: 'live', now: live, usual: 'gemini-4-live', choices: ['gemini-4-live', 'gemini-9-live'] }, { part: 'answers', now: 'gemini-3.5-flash-lite', usual: 'gemini-3.5-flash-lite', choices: ['gemini-3.5-flash-lite'] }],
  })
  await page.route('**/ai-setup**', async (r) => {
    const q = r.request(), path = new URL(q.url()).pathname
    if (path.endsWith('/test')) return r.fulfill({ json: [{ part: 'answers', ok: true, why: null }, { part: 'live', ok: false, why: 'The limit of the key is used up. Check the billing of the account.' }] })
    if (path.includes('/keys/')) {
      if (q.method() === 'DELETE') key = null
      else if ((q.postDataJSON() as { value: string }).value === 'wrong') return r.fulfill({ status: 422, json: { detail: { code: 'ai_setup', message: 'The key was refused. It was not saved.' } } })
      else key = (q.postDataJSON() as { value: string }).value
    }
    if (path.endsWith('/models')) live = (q.postDataJSON() as { live: string }).live
    return r.fulfill({ json: state() })
  })
  await as(page, 'owner')
  await page.goto('/settings/ai-usage')
  const box = page.getByTestId('ai-keys')
  await expect(box.getByText('Not set', { exact: true }).first()).toBeVisible()
  const field = box.getByLabel('Google AI key')
  await expect(field).toHaveAttribute('type', 'password')
  await field.fill('wrong')
  await box.getByRole('button', { name: 'Save key' }).click()
  await expect(box.getByText('The key was refused. It was not saved.')).toBeVisible()
  await field.fill('good-key-9876')
  await box.getByRole('button', { name: 'Save key' }).click()
  await expect(box.getByText('Set. Ends with 9876')).toBeVisible()
  await expect(page.getByTestId('ai-test')).toContainText('Answers: works')
  await expect(page.getByTestId('ai-test')).toContainText('Check the billing')
  await expect(page.locator('body')).not.toContainText('good-key')
  await page.getByTestId('ai-models').locator('summary').click()
  await box.getByLabel('Live talk', { exact: true }).selectOption('gemini-9-live')
  await page.screenshot({ path: `test-results/ai-setup-${info.project.name}.png`, fullPage: true })
  await box.getByRole('button', { name: 'Save models' }).click()
  await expect(page.getByText('Models saved')).toBeVisible()
  expect(live).toBe('gemini-9-live')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await box.getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(box.getByRole('button', { name: 'Add' }).first()).toBeVisible()
})

test('staff see their minutes and nothing about keys', async ({ page }) => {
  await as(page, 'staff')
  await page.goto('/settings/ai-usage')
  await expect(page.getByTestId('ai-mine')).toBeVisible()
  await expect(page.getByTestId('ai-keys')).toHaveCount(0)
})
