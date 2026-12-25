/** Connected AI: the owner signs in, presses Allow, Claude can ask; Disconnect and the switch stop it at once. */
import type { Page } from '@playwright/test'
import { BACK, register, swap, callTool } from './connect'
import { expect, test } from './fixtures'
import { seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const shot = async (page: Page, name: string) => { await page.screenshot({ path: `test-results/connect-${name}-${test.info().project.name}.png`, fullPage: true }) }

test('sign in, Allow, use, disconnect', async ({ page, baseURL }) => {
  const base = baseURL!
  await page.route('https://claude.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Back in Claude</h1>' }))
  const { client_id, ask } = await register(base)
  // Not signed in: the login page first, then back to the same question.
  await page.goto(`/connect/allow?${new URLSearchParams(ask)}`)
  await page.locator('input[autocomplete="username"], input[type="email"], input[name="email"]').first().fill(s.owner.email)
  await page.locator('input[type="password"]').first().fill(s.owner.password)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Allow Claude to use Harisree?' })).toBeVisible()
  await expect(page.getByText('Outside AI is off now. Allow turns it on.')).toBeVisible()
  await fits(page)
  await shot(page, 'allow')
  await page.getByTestId('allow-yes').click()
  await page.waitForURL(`${BACK}?**`)
  const back = new URL(page.url()).searchParams
  expect([back.get('state'), back.get('iss')]).toEqual(['st 1', base])
  const key = (await swap(base, client_id, back.get('code')!)).access_token
  expect((await callTool(base, key, 'low_stock', {})).bad).toBe(false)

  // Opening the app again does not come back to the question.
  await page.goto('/')
  await expect(page).toHaveURL(/\/home$/)
  await page.goto('/settings/connected-ai')
  await expect(page.getByRole('switch')).toBeChecked()
  await expect(page.getByTestId('connected-row')).toContainText('1 question today')
  await expect(page.getByTestId('connected-address')).toContainText('/mcp')
  await page.getByTestId('steps-claude').locator('summary').click()
  await page.getByTestId('steps-chatgpt').locator('summary').click()
  await expect(page.getByRole('heading', { name: /^Gemini, or any AI/ })).toBeVisible()
  await fits(page)
  await shot(page, 'settings')

  await page.getByRole('switch').click()
  await expect(page.getByRole('switch')).not.toBeChecked()
  await expect(page.getByRole('switch')).toBeEnabled()
  await expect(callTool(base, key, 'low_stock', {})).rejects.toThrow('401')
  await page.getByRole('switch').click()
  await expect(page.getByRole('switch')).toBeChecked()
  await expect(page.getByRole('switch')).toBeEnabled()
  expect((await callTool(base, key, 'low_stock', {})).bad).toBe(false)
  await page.getByRole('button', { name: 'Disconnect' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click()
  await expect(page.getByTestId('connected-none')).toBeVisible()
  await expect(callTool(base, key, 'low_stock', {})).rejects.toThrow('401')
})

test('ChatGPT window: another Harisree window signing in never takes the question away', async ({ page, context, baseURL }) => {
  await context.route('https://claude.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: '<h1>Back in Claude</h1>' }))
  const { client_id, ask } = await register(baseURL!)
  const login = async (p: Page) => {
    await p.locator('input[autocomplete="username"], input[type="email"], input[name="email"]').first().fill(s.owner.email)
    await p.locator('input[type="password"]').first().fill(s.owner.password)
    await p.keyboard.press('Enter')
  }
  // The AI tool's own window opens the question; before the person signs in there, Harisree is opened and signed in elsewhere.
  await page.goto('about:blank')
  const [popup] = await Promise.all([context.waitForEvent('page'), page.evaluate((u) => { window.open(u, 'ai', 'width=500,height=700') }, `${baseURL}/connect/allow?${new URLSearchParams(ask)}`)])
  await expect(popup.locator('input[type="password"]').first()).toBeVisible()
  const other = await context.newPage()
  await other.goto('/login')
  await login(other)
  await expect(other).toHaveURL(/\/home$/)
  if (popup.url().includes('/login')) await login(popup)
  await expect(popup.getByRole('heading', { name: 'Allow Claude to use Harisree?' })).toBeVisible()
  await popup.getByTestId('allow-yes').click()
  await popup.waitForURL(`${BACK}?**`)
  expect((await swap(baseURL!, client_id, new URL(popup.url()).searchParams.get('code')!)).access_token).toBeTruthy()
})

test('a wrong request is refused; Do not allow goes back', async ({ page, baseURL }) => {
  await page.route('https://claude.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: 'back' }))
  const { ask } = await register(baseURL!)
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(`/connect/allow?${new URLSearchParams({ ...ask, redirect_uri: 'https://evil.example/cb' })}`)
  await expect(page.getByRole('alert')).toContainText('did not come from Claude or ChatGPT')
  await shot(page, 'wrong')
  await page.goto(`/connect/allow?${new URLSearchParams(ask)}`)
  await page.getByRole('button', { name: 'Do not allow' }).click()
  await page.waitForURL(`${BACK}?error=access_denied**`)
})

test('a staff person cannot allow', async ({ page, baseURL }) => {
  const { ask } = await register(baseURL!)
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
  await page.goto(`/connect/allow?${new URLSearchParams(ask)}`)
  await expect(page.getByRole('heading', { name: 'Only the owner can do this' })).toBeVisible()
  await expect(page.getByTestId('allow-yes')).toHaveCount(0)
})
