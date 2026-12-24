import { expect, test } from './fixtures'
import { createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let tag: string
let ref: { supplierId: string; itemId: string; itemName: string }
let human: string

test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  ref = await createSupplierAndItem(s, `SEARCHCO ${tag}`, `QZITEM ${tag} 5KG`)
  human = (await createPurchase(s, ref, { qty: 3 })).human_id
})

test('owner searches items, bills and suppliers, then recents are remembered', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/search')
  await expect(page.getByTestId('search-idle')).toBeVisible()
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill('q')
  await expect(page.getByTestId('search-idle')).toBeVisible()
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill(`QZITEM ${tag}`)
  await expect(page.getByTestId('search-item').filter({ hasText: ref.itemName })).toBeVisible()
  await expect(page.getByTestId('search-bill').filter({ hasText: human })).toBeVisible()
  await expect(page.getByTestId('search-item').getByTestId('call')).toHaveAttribute('href', 'tel:9876501234')
  await page.getByRole('button', { name: /^Bills \(/ }).click()
  await expect(page.getByTestId('search-item')).toHaveCount(0)
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill(`SEARCHCO ${tag}`)
  await page.getByRole('button', { name: /^Suppliers \(/ }).click()
  await expect(page.getByTestId('search-supplier')).toContainText(ref.itemName)
  await expect(page.getByTestId('search-supplier').getByTestId('call')).toHaveAttribute('href', 'tel:9876501234')
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill('zzqq-nothing-here')
  await expect(page.getByText('No matching results')).toBeVisible()
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(page.getByTestId('search-recents')).toContainText(`QZITEM ${tag}`)
  await page.getByTestId('search-recents').getByRole('button', { name: `QZITEM ${tag}` }).click()
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByTestId('search-item').getByRole('link', { name: ref.itemName }).click()
  await expect(page).toHaveURL(new RegExp(`/catalog/item/${ref.itemId}`))
})

test('staff find who to call, without any price, and open a bill in staff history', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.staff.refresh)
  await page.goto('/staff/search')
  await expect(page.getByRole('button', { name: 'Item gallery' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Search', exact: true }).fill(`QZITEM ${tag}`)
  await expect(page.getByTestId('search-item').filter({ hasText: ref.itemName })).toBeVisible()
  const found = page.getByTestId('search-item').filter({ hasText: ref.itemName })
  await expect(found).toContainText('Last 3 bags')
  await expect(found.getByRole('link', { name: `Call supplier SEARCHCO ${tag}` })).toHaveAttribute('href', 'tel:9876501234')
  await expect(page.getByTestId('search-page')).not.toContainText('₹')
  await page.getByTestId('search-bill').filter({ hasText: human }).click()
  await expect(page).toHaveURL(/\/staff\/purchase-history\//)
})

test('a word the app does not know is learned after two people used it', async ({ page }) => {
  const word = `chakkara${tag.toLowerCase()}`
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  const box = page.getByRole('textbox', { name: 'Search', exact: true })
  for (const times of [1, 2]) {
    await page.goto('/search')
    await box.fill(word)
    await expect(page.getByText('No matching results')).toBeVisible()
    await box.fill(`QZITEM ${tag}`)
    const learned = page.waitForResponse((r) => r.url().endsWith('/learning/words') && r.request().method() === 'POST')
    await page.getByTestId('search-item').getByRole('link', { name: ref.itemName }).click()
    expect((await (await learned).json()).times).toBe(times)
  }
  await page.goto('/search')
  await box.fill(word)
  await expect(page.getByTestId('search-item')).toContainText(ref.itemName)
  await page.goto('/settings/learning')
  const row = page.getByTestId('learned-word').filter({ hasText: word })
  await expect(row).toContainText(ref.itemName)
  await row.getByRole('button', { name: `Remove the word ${word}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(row).toHaveCount(0)
})
