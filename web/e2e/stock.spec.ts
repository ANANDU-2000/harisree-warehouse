import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, seed, type Seeded } from './seed'

type Row = { id: string; name: string; current_stock: string; physical_stock_qty: string | null; stock_status: string }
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
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search stock').fill(tag.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(2)
  const row = page.getByTestId('stock-row').filter({ hasText: rice })
  const wideView = (page.viewportSize()?.width ?? 0) >= 1024
  // System and Plan columns show on every width; Counted/Diff are columns on desktop and sit under the name on phone.
  await expect(row.getByTestId('stock-cell-system')).toHaveText(fmt(r.current_stock)!)
  await expect(row.getByTestId('stock-cell-plan')).toBeVisible()
  if (wideView) await expect(row.getByTestId('stock-cell-counted')).toContainText(fmt(r.physical_stock_qty) ?? 'Not')
  else await expect(row).toContainText(r.physical_stock_qty == null ? 'Not counted' : `Counted ${fmt(r.physical_stock_qty)}`)
  const attaRow = page.getByTestId('stock-row').filter({ hasText: atta })
  if (wideView) await expect(attaRow.getByTestId('stock-cell-counted')).toContainText('Not')
  else await expect(attaRow).toContainText('Not counted')
})

test('search, unit filter, clear filters and status chip', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search stock').fill(`atta ${tag}`.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(1)
  await expect(page.getByTestId('stock-row')).toContainText(atta)
  await page.getByLabel('Search stock').fill(tag.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(2)

  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  const sheet = page.getByTestId('stock-filter-sheet')
  await sheet.getByRole('button', { name: 'KG', exact: true }).click()
  await sheet.getByRole('button', { name: 'Apply' }).click()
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

test('row tap opens actions (phone/tablet) or the detail pane (desktop); activity tab shows the feed', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search stock').fill(tag.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(2)
  await page.getByTestId('stock-row').filter({ hasText: rice }).click()
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    const pane = page.getByTestId('stock-detail-pane')
    await expect(pane.getByRole('heading', { name: rice })).toBeVisible()
    await expect(pane.getByRole('button', { name: 'Verify physical' })).toBeVisible()
    await expect(pane.getByTestId('stock-pane-activity')).toBeVisible()
  } else {
    const sheet = page.getByTestId('stock-row-actions')
    await expect(sheet).toContainText(rice)
    await expect(sheet.getByTestId('stock-metric-strip')).toContainText('Physical')
    for (const l of ['Update physical stock', 'Update system stock', 'Add purchase quantity', 'View item activity']) {
      await expect(sheet.getByRole('button', { name: l })).toBeVisible()
    }
    await page.keyboard.press('Escape')
  }
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  await page.getByRole('menuitem', { name: 'Stock movement' }).click()
  await expect(page.getByRole('heading', { name: 'Stock activity' })).toBeVisible()
  const feed = page.getByTestId('stock-change-row')
  await expect(feed.filter({ hasText: 'Purchase received' })).toHaveCount(1)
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

test('owner saves a physical count and a system update (with undo) through the sheets', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search stock').fill(atta.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(1)
  const find = async () => (await apiList(`&q=${encodeURIComponent(atta)}`)).items.find((x) => x.name === atta)!
  const wide = (page.viewportSize()?.width ?? 0) >= 1024
  await page.getByTestId('stock-row-name').click()
  if (wide) await page.getByTestId('stock-detail-pane').getByRole('button', { name: 'Verify physical' }).click()
  else await page.getByTestId('stock-row-actions').getByRole('button', { name: 'Update physical stock' }).click()
  const sheet = page.getByTestId('stock-update-sheet')
  await expect(sheet).toContainText('Floor remaining (Physical)')
  await expect(sheet.getByRole('button', { name: 'SAVE SYSTEM STOCK' })).toHaveCount(0)
  await sheet.getByLabel('Floor remaining (Physical)').fill('')
  await expect(sheet.getByRole('button', { name: 'SAVE PHYSICAL COUNT' })).toBeDisabled()
  await sheet.getByLabel('Floor remaining (Physical)').fill('7')
  await expect(page.getByTestId('stock-update-diff')).toContainText('entered 7')
  await sheet.getByRole('button', { name: 'SAVE PHYSICAL COUNT' }).click()
  await expect.poll(async () => (await find()).physical_stock_qty && Number((await find()).physical_stock_qty)).toBe(7)
  await expect(page.getByText('Physical saved — system ledger unchanged')).toBeVisible()
  const sysBefore = Number((await find()).current_stock)

  // system update + undo
  await page.getByTestId('stock-row-name').click()
  if (wide) await page.getByTestId('stock-detail-pane').getByRole('button', { name: 'More' }).click()
  if (wide) await page.getByRole('menuitem', { name: 'Update system stock' }).click()
  else await page.getByTestId('stock-row-actions').getByRole('button', { name: 'Update system stock' }).click()
  await expect(sheet).toContainText('Entered system quantity')
  await sheet.getByLabel('Entered system quantity').fill('25')
  await sheet.getByRole('button', { name: 'Damage' }).click()
  await sheet.getByRole('button', { name: 'SAVE SYSTEM STOCK' }).click()
  await expect.poll(async () => Number((await find()).current_stock)).toBe(25)
  await expect(page.getByText(`System stock updated — ${atta}`)).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(async () => Number((await find()).current_stock)).toBe(sysBefore)
  const audits = await call<{ adjustment_type: string; reason: string | null }[]>(`/v1/businesses/${s.businessId}/stock/audit/recent?limit=250`, { token: s.owner.access })
  expect(audits.some((a) => a.reason?.startsWith('Damage'))).toBe(true)
})

test('a physical count saved offline is queued on the phone and syncs when the network returns', async ({ page, context }) => {
  await open(page)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByLabel('Search stock').fill(rice.toLowerCase())
  await expect(page.getByTestId('stock-row')).toHaveCount(1)
  const find = async () => (await apiList(`&q=${encodeURIComponent(rice)}`)).items.find((x) => x.name === rice)!
  const wide = (page.viewportSize()?.width ?? 0) >= 1024
  await page.getByTestId('stock-row-name').click()
  if (wide) await page.getByTestId('stock-detail-pane').getByRole('button', { name: 'Verify physical' }).click()
  else await page.getByTestId('stock-row-actions').getByRole('button', { name: 'Update physical stock' }).click()
  const sheet = page.getByTestId('stock-update-sheet')
  await sheet.getByLabel('Floor remaining (Physical)').fill('6')
  await context.setOffline(true)
  await sheet.getByRole('button', { name: 'SAVE PHYSICAL COUNT' }).click()
  await expect(page.getByText('Count saved on this phone and will sync automatically.')).toBeVisible()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hx.countQueue') ?? '[]').length)).toBe(1)
  await context.setOffline(false)
  await expect.poll(async () => Number((await find()).physical_stock_qty)).toBe(6)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hx.countQueue') ?? '[]').length)).toBe(0)
})
