import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let purchaseId: string, itemId: string
test.beforeAll(async () => {
  s = await seed()
  const ref = await createSupplierAndItem(s, 'GUIDE TRADERS', 'GUIDE RICE 50KG')
  itemId = ref.itemId
  purchaseId = (await createPurchase(s, ref, { qty: 4 })).id
})
const as = (page: Page, who: 'owner' | 'staff') => page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s[who].refresh)

/** Next, Next … to the end. Each lit part must be on screen and free of the card. */
async function walk(page: Page) {
  const count = page.getByTestId('guide-count')
  const total = Number(/of (\d+)/.exec((await count.textContent())!)![1])
  const { width, height } = page.viewportSize()!
  let lit = 0
  for (let i = 1; i <= total; i++) {
    await expect(count).toHaveText(`${i} of ${total}`)
    await page.waitForTimeout(400)
    const card = (await page.getByTestId('guide-card').boundingBox())!
    expect(card.x >= 0 && card.y >= 0 && card.x + card.width <= width + 1 && card.y + card.height <= height + 1).toBe(true)
    if (await page.getByTestId('guide-hole').count()) {
      const hole = (await page.getByTestId('guide-hole').boundingBox())!
      expect(hole.y + hole.height <= card.y + 1 || card.y + card.height <= hole.y + 1).toBe(true)
      lit++
    }
    await page.getByTestId('guide-next').click()
  }
  return lit
}

for (const [who, paths] of [
  ['owner', ['/home', '/stock', '/purchase', '/purchase/new', '/reports', '/contacts', '/barcode/scan', '/settings', '/settings/ai-usage', '/purchase/scan-draft', 'item', 'receive']],
  ['staff', ['/staff/home', '/staff/stock', '/staff/search', '/staff/scan', '/staff/deliveries', '/notifications', '/purchase/scan-draft']],
] as const) {
  test(`${who}: every page has one guide button and its steps point at real parts`, async ({ page }) => {
    test.setTimeout(120_000)
    await as(page, who)
    for (const p of paths) {
      await page.goto(p === 'item' ? `/catalog/item/${itemId}` : p === 'receive' ? `/purchase/receive/${purchaseId}` : p)
      const btn = page.locator('[data-testid=guide-button]:visible')
      await expect(btn, p).toHaveCount(1)
      await page.waitForLoadState('networkidle')
      await btn.click()
      await expect(page.getByTestId('guide-card'), p).toBeVisible()
      const lit = await walk(page)
      if (!['/staff/search', '/notifications'].includes(p)) expect(lit, p).toBeGreaterThan(0)
      await expect(page.getByTestId('guide')).toHaveCount(0)
    }
  })
}

test('offered once on Home; Malayalam, sound, keyboard, skip a page, close', async ({ page }) => {
  await as(page, 'owner')
  await page.goto('/home')
  await page.getByTestId('guide-offer').getByRole('button', { name: 'മലയാളം' }).click()
  const guide = page.getByTestId('guide')
  await expect(guide.getByTestId('guide-text')).toHaveAttribute('lang', 'ml')
  await expect(guide.getByTestId('guide-text')).toContainText('സ്റ്റോക്ക്')
  await guide.getByRole('button', { name: 'English' }).click()
  await expect(guide.getByTestId('guide-text')).toContainText('real stock')
  await guide.getByTestId('guide-sound').click()
  await expect(guide.getByTestId('guide-sound')).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('ArrowRight')
  await expect(guide).toHaveAttribute('data-step', '2')
  await page.keyboard.press('ArrowLeft')
  await expect(guide).toHaveAttribute('data-step', '1')
  await guide.getByTestId('guide-skip').click() // whole app: on to the next page
  await expect(page).toHaveURL(/\/stock$/)
  await expect(guide).toHaveAttribute('data-topic', 'stock')
  await expect(guide.getByTestId('guide-count')).toHaveText(/1 of \d/)
  await page.keyboard.press('Escape')
  await expect(guide).toHaveCount(0)
  await page.goto('/home')
  await expect(page.getByTestId('home-page')).toBeVisible()
  await expect(page.getByTestId('guide-offer')).toHaveCount(0)
})

test('user guide: search, Malayalam, voice tour; the About part says what the value is', async ({ page }) => {
  await as(page, 'staff')
  await page.goto('/settings/help')
  await expect(page.locator('#deliveries')).toBeVisible()
  await expect(page.locator('#ai-report')).toHaveCount(0)
  await page.getByRole('searchbox', { name: 'Search the guide' }).or(page.getByLabel('Search the guide')).first().fill('damaged')
  await expect(page.getByTestId('help-topic')).toHaveCount(2) // receiving goods, and "Tell the owner"
  await expect(page.getByText('Say if anything is damaged or missing.')).toBeVisible()
  await page.getByTestId('help-tour').click()
  await expect(page.getByTestId('guide')).toBeVisible()
  await page.getByTestId('guide-close').click()
  await expect(page.getByTestId('help-about')).toHaveCount(0) // what the AI costs is not for staff
  await as(page, 'owner')
  await page.goto('/settings/about') // the old address opens that part of the one guide
  await expect(page).toHaveURL(/\/settings\/help#about$/)
  await expect(page.getByTestId('about-page')).toBeVisible()
  await expect(page.getByTestId('about-page')).toContainText('about ₹10 to 25 lakh')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
