import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

type Row = { id: string; name: string; current_stock: string; in_hand: string; physical_stock_qty: string | null; stock_status: string }
let s: Seeded
let rice: string
let atta: string
let tag: string
test.beforeAll(async () => {
  s = await seed() // fresh business (default catalog + 2 tagged items)
  tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  rice = `RICE ${tag} 50KG`
  atta = `ATTA ${tag} 50KG`
  const r = await createSupplierAndItem(s, `STK TRADERS ${tag}`, rice)
  await createSupplierAndItem(s, `STK MILLS ${tag}`, atta)
  const p = await createPurchase(s, r, { qty: 10 })
  const b = `/v1/businesses/${s.businessId}/trade-purchases/${p.id}`
  const full = await call<{ lines: { id: string; qty: string }[] }>(b, { token: s.owner.access })
  await call(`${b}/dispatch`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${b}/arrive`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`${b}/verify`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ lines: full.lines.map((l) => ({ line_id: l.id, received_qty: l.qty })) }) })
  const st = await call<{ delivery_status?: string }>(b, { token: s.owner.access })
  if (st.delivery_status !== 'stock_committed') await call(`${b}/commit-stock`, { method: 'POST', token: s.owner.access, body: '{}' })
  await call(`/v1/businesses/${s.businessId}/stock/${r.itemId}/physical-update`, {
    method: 'POST', token: s.owner.access, body: JSON.stringify({ counted_qty: '8', adjustment_type: 'verification', reason: 'e2e floor count' }),
  })
})

async function open(page: Page, path = '/stock') {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(path)
  await expect(page.getByTestId('stock-page')).toBeVisible()
}
const apiList = (q = '') =>
  call<{ items: Row[]; total: number }>(`/v1/businesses/${s.businessId}/stock/list?per_page=50&sort=recent${q}`, { token: s.owner.access })
const fmt = (v: string | null) => (v == null ? null : Math.round(Number(v)).toLocaleString('en-IN'))

test('list rows, counts, paging and cells match the live stock API', async ({ page }) => {
  const api = await apiList()
  const bundle = await call<{ status_counts: { total_items: number } }>(`/v1/businesses/${s.businessId}/stock/shell-bundle?per_page=50&sort=recent`, { token: s.owner.access })
  const mine = await apiList(`&q=${tag}`)
  expect(mine.total).toBe(2)
  const r = mine.items.find((x) => x.name === rice)!
  expect(Number(r.current_stock)).toBeGreaterThan(0)
  await open(page)
  await expect(page.getByTestId('stock-row')).toHaveCount(Math.min(50, api.total))
  await expect(page.getByTestId('stock-status-chips').getByRole('button', { name: /^All/ })).toContainText(String(bundle.status_counts.total_items || api.total))
  if (api.total > 50) {
    await expect(page.getByTestId('stock-pager')).toContainText(`Showing 50 of ${api.total}`)
    await page.getByTestId('stock-row').last().scrollIntoViewIfNeeded()
    await expect.poll(() => page.getByTestId('stock-row').count()).toBeGreaterThan(50)
  }
  await page.getByLabel('Search stock').fill(tag.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(2)
  const row = page.getByTestId('stock-row').filter({ hasText: rice })
  // System, Physical, Difference and Order show on every width.
  await expect(row.getByTestId('stock-cell-hand')).toContainText(fmt(r.in_hand)!)
  await expect(row.getByTestId('stock-cell-system')).toHaveText(fmt(r.current_stock)!)
  await expect(row.getByTestId('stock-cell-diff')).toContainText(String(Math.abs(Number(r.current_stock) - Number(r.in_hand))))
  await expect(row.getByTestId('stock-cell-plan')).toBeVisible()
  await expect(row).toContainText('Checked')
  const attaRow = page.getByTestId('stock-row').filter({ hasText: atta })
  await expect(attaRow.getByTestId('stock-cell-hand')).toHaveText('—') // nobody has checked it: no made-up number
})

test('search, unit filter, clear filters and status chip', async ({ page }) => {
  await open(page)
  await page.getByLabel('Search stock').fill(`atta ${tag}`.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(1)
  await expect(page.getByTestId('stock-row')).toContainText(atta)
  await page.getByLabel('Search stock').fill(tag.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(2)

  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  const sheet = page.getByTestId('stock-filter-sheet')
  await sheet.getByRole('button', { name: 'KG', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByTestId('stock-empty')).toContainText('No items match filters')
  await expect(page.getByRole('button', { name: 'Filters', exact: true })).toContainText('1')
  await page.getByTestId('stock-empty').getByRole('button', { name: 'Clear filters' }).click()
  const all = await apiList()
  await expect(page.getByTestId('stock-row')).toHaveCount(Math.min(50, all.total))

  const outApi = await apiList('&status=out')
  await page.getByTestId('stock-status-chips').getByRole('button', { name: /^Out/ }).click()
  await expect(page.getByTestId('stock-row').or(page.getByTestId('stock-empty')).first()).toBeVisible()
  await expect(page.getByTestId('stock-row')).toHaveCount(Math.min(50, outApi.total))
})

test('row tap opens the item card, ready to count; activity tab shows the feed', async ({ page }) => {
  await open(page)
  await page.getByLabel('Search stock').fill(tag.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(2)
  await page.getByTestId('stock-row').filter({ hasText: rice }).getByTestId('stock-row-name').click()
  const card = page.getByTestId('item-stock-card')
  await expect(card).toHaveCount(1)
  await expect(card.getByLabel(/Physical stock now/)).toBeVisible()
  for (const l of ['Edit System stock', 'Edit Reorder level', /^(New purchase|Order \d+ BAG)$/, 'Item details']) await expect(card.getByRole('button', { name: l })).toBeVisible()
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    await expect(page.getByTestId('stock-detail-pane').getByRole('heading', { name: rice })).toBeVisible()
    await expect(page.getByTestId('stock-pane-activity')).toBeVisible()
  } else {
    await expect(page.getByRole('dialog', { name: rice })).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('menuitem', { name: 'Stock movement' }).click()
  await expect(page.getByRole('heading', { name: 'Stock activity' })).toBeVisible()
  const feed = page.getByTestId('stock-change-row')
  await expect(feed.filter({ hasText: 'Received' })).toHaveCount(1)
  await expect(feed.first()).toContainText(rice)
})

test('owner exports stock CSV', async ({ page }) => {
  await open(page)
  await expect(page.getByTestId('stock-row').first()).toBeVisible()
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  const dl = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Download stock Excel' }).click()
  const file = await dl
  expect(file.suggestedFilename()).toBe('harisree_stock_export.csv')
})

test('count, System edit, reorder level and undo, all in place on one card', async ({ page }) => {
  await open(page)
  await page.getByLabel('Search stock').fill(atta.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(1)
  const find = async () => (await apiList(`&q=${encodeURIComponent(atta)}`)).items.find((x) => x.name === atta)!
  const hand = async () => Number((await find()).in_hand)
  const system = async () => Number((await find()).current_stock)
  const card = page.getByTestId('item-stock-card')
  const wide = (page.viewportSize()?.width ?? 0) >= 1024
  await page.getByTestId('stock-row-name').click()
  await card.getByLabel(/Physical stock now/).fill('')
  await expect(card.getByRole('button', { name: 'Save physical stock' })).toBeDisabled()
  await card.getByLabel(/Physical stock now/).fill('7')
  await expect(card.getByTestId('card-gap')).toHaveText('7 BAG extra')
  await card.getByRole('button', { name: 'Save physical stock' }).click()
  await expect.poll(hand).toBe(7)
  expect(await system()).toBe(0) // a count never changes System
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByText('Count undone')).toBeVisible()
  await expect.poll(hand).toBe(0)

  if (!wide) await page.getByTestId('stock-row-name').click()
  await card.getByRole('button', { name: 'Edit System stock' }).click()
  await card.getByLabel('System stock', { exact: true }).fill('25')
  await card.getByRole('button', { name: 'Save System stock' }).click()
  await expect.poll(system).toBe(25)
  await expect(card.getByTestId('card-system')).toContainText('25')
  await expect(card.getByTestId('card-in-hand')).toHaveText('—') // still not checked on the shelf
  await card.getByRole('button', { name: 'Edit Reorder level' }).click()
  await card.getByLabel('Reorder level', { exact: true }).fill('30')
  await card.getByRole('button', { name: 'Save Reorder level' }).click()
  await expect(card.getByTestId('card-reorder')).toContainText('30')
  await expect(card.getByTestId('item-status-chip')).toHaveText('Low')
  await card.getByLabel(/Physical stock now/).fill('22')
  await expect(card.getByTestId('card-gap')).toHaveText('3 BAG sold or missing')
  await card.getByRole('button', { name: 'Save physical stock' }).click()
  await expect.poll(hand).toBe(22)
  expect(await system()).toBe(25)
  await expect(page.getByTestId('stock-cell-hand')).toContainText('22')
  await expect(page.getByTestId('stock-cell-diff')).toContainText('3')
})

test('ten or more items fit on one screen', async ({ page }) => {
  await open(page)
  await expect(page.getByTestId('stock-row').nth(10)).toBeAttached()
  const bottom = (page.viewportSize()?.height ?? 0) - ((page.viewportSize()?.width ?? 0) < 600 ? 56 : 0)
  const seen = await page.getByTestId('stock-row').evaluateAll((rows, y) => rows.filter((r) => r.getBoundingClientRect().bottom <= y).length, bottom)
  expect(seen).toBeGreaterThanOrEqual(10)
})

test('the pencil on a number opens that number ready to type, and hovering a row shows its details', async ({ page }) => {
  await open(page)
  await page.getByLabel('Search stock').fill(atta.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(1)
  const card = page.getByTestId('item-stock-card')
  if ((page.viewportSize()?.width ?? 0) >= 600) {
    await page.getByTestId('stock-row-name').hover()
    await expect(page.getByTestId('stock-hover')).toContainText('Reorder level')
  }
  await page.getByRole('button', { name: `Change System stock of ${atta}` }).click()
  await expect(card.getByLabel('System stock', { exact: true })).toBeFocused()
  await expect(page.getByTestId('stock-hover')).toHaveCount(0)
  if ((page.viewportSize()?.width ?? 0) < 1024) {
    const sheet = page.getByRole('dialog', { name: atta })
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toBeHidden()
  }
  await page.getByRole('button', { name: `Change Physical stock of ${atta}` }).click()
  await expect(card.getByLabel(/Physical stock now/)).toBeFocused()
})

test('a physical count saved offline is queued on the phone and syncs when the network returns', async ({ page, context }) => {
  await open(page)
  await page.getByLabel('Search stock').fill(rice.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(1)
  const find = async () => (await apiList(`&q=${encodeURIComponent(rice)}`)).items.find((x) => x.name === rice)!
  await page.getByTestId('stock-row-name').click()
  const sheet = page.getByTestId('item-stock-card')
  await sheet.getByLabel(/Physical stock now/).fill('6')
  await context.setOffline(true)
  await sheet.getByRole('button', { name: 'Save physical stock' }).click()
  await expect(page.getByText(/Count saved on this phone and will sync automatically/)).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hx.countQueue') ?? '[]').length)).toBe(1)
  await context.setOffline(false)
  await expect.poll(async () => Number((await find()).physical_stock_qty), { timeout: 20_000 }).toBe(6)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hx.countQueue') ?? '[]').length)).toBe(0)
})
