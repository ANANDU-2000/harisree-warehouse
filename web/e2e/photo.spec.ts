/** A photo of a notebook: the reading is faked, everything after it is the real server. */
import { expect, test } from './fixtures'
import { call, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let ref: Awaited<ReturnType<typeof createSupplierAndItem>>
let supplier: string
let tag: string
const PNG = { name: 'page.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }

test.beforeAll(async () => {
  s = await seed()
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  supplier = `PHOTOCO ${tag}`
  ref = await createSupplierAndItem(s, supplier, `KNOWN ${tag} 50KG`)
})

const post = <T,>(path: string, body: unknown, token = s.owner.access) => call<T>(`/v1/businesses/${s.businessId}${path}`, { method: 'POST', token, body: JSON.stringify(body) })

/** What the server would answer for a page with one known item, one new one, and a total that does not fit. */
async function reading(name: string) {
  const id = Math.random().toString(16).slice(2)
  const items = await post<{ lines: { name: string }[] }>('/agent/item-card', { said: {}, draft: { supplier, lines: [{ name, unit: 'bag', size: 25, type: 'General', buy: 1000, sell: 1100, basis: 'per_unit', ref: `${id}:1` }] } })
  const draft = {
    supplier, purchase_date: null, request_id: id, ask_rates: true, pick_only_match: true, photo: { total: 99000, no_date: true },
    lines: [
      { item: ref.itemName, qty: 10, unit: 'bag', rate: 2100, rate_basis: 'per_unit', ref: `${id}:0`, check: ['sell'] },
      { item: items.lines[0]!.name, qty: 4, unit: 'bag', rate: 1000, rate_basis: 'per_unit', selling_rate: 1100, selling_rate_basis: 'per_unit', ref: `${id}:1`, check: [] },
    ],
  }
  return { known: [ref.itemName], steps: [{ kind: 'items', card: items }, { kind: 'purchase', draft, card: await post('/agent/purchase-card', draft) }] }
}

test('new items first, then the purchase, each with its own Save', async ({ page }) => {
  const answer = await reading(`FRESH ${tag}${test.info().project.name.slice(0, 1)}`)
  await page.route('**/agent/photo', async (r) => {
    expect((r.request().postDataJSON() as { images: string[] }).images).toHaveLength(2)
    await r.fulfill({ json: answer })
  })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/purchase/scan-draft')
  await page.getByTestId('scan-file').setInputFiles([PNG, { ...PNG, name: 'b.png' }])
  await expect(page.getByAltText('Page 2')).toBeVisible()
  await page.getByTestId('scan-read').click()
  await expect(page.getByTestId('scan-step')).toContainText('1 of 2')
  const items = page.getByTestId('item-card')
  await items.getByTestId('new-name-0').getByRole('button').click() // the person gives it a better name
  await items.getByLabel('Item name').fill(`RENAMED ${tag} 25KG`)
  await items.getByRole('button', { name: 'Done' }).click()
  await expect(items.getByTestId('item-card-save')).toBeEnabled()
  await items.getByTestId('item-card-save').click()
  const buy = page.getByTestId('purchase-card')
  await expect(buy).toContainText(`RENAMED ${tag} 25KG`) // the waiting purchase has it
  await expect(buy).toContainText('Not clear on the photo')
  await expect(buy).toContainText('No date on the page, so today')
  await expect(page.getByTestId('card-paper-total')).toContainText('₹99,000')
  await expect(page.getByTestId('card-total')).toContainText('₹25,000')
  await page.screenshot({ path: `test-results/photo-${test.info().project.name}.png`, fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await page.getByTestId('card-save').click()
  await expect(page.getByTestId('scan-done')).toContainText('All done')
  await expect(page.getByTestId('scan-saved').getByRole('listitem')).toHaveCount(2)
})

test('an unreadable photo says what to do and keeps the pages', async ({ page }) => {
  await page.route('**/agent/photo', (r) => r.fulfill({ json: { steps: [], known: [], message: 'No items could be read. Take the photo closer, flat and in good light.' } }))
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/purchase/scan-draft')
  await page.getByTestId('scan-file').setInputFiles(PNG)
  await page.getByTestId('scan-read').click()
  await expect(page.getByTestId('scan-message')).toContainText('closer')
  await expect(page.getByTestId('scan-read')).toBeVisible()
  await page.getByTestId('scan-file').setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('not a photo') })
  await page.getByTestId('scan-read').click()
  await expect(page.getByTestId('scan-message')).toContainText('not a photo')
})
