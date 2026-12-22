import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, getPurchase, seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => {
  s = await seed()
})
const uniq = (p: string) => `${p} ${Math.random().toString(36).slice(2, 7)}`.toUpperCase()
const isPhone = () => test.info().project.name === 'phone'

async function openNew(page: Page) {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/purchase/new')
  await expect(page.getByTestId('purchase-wizard')).toBeVisible()
}
async function pickSupplier(page: Page, name: string) {
  const box = page.getByTestId('supplier-field').getByRole('combobox')
  await box.click()
  await box.fill(name.slice(0, 8))
  await page.getByRole('option', { name: new RegExp(name) }).click()
  await expect(box).toHaveValue(name)
}
async function addLine(page: Page, item: string, bags: string, ratePerKg: string) {
  const sheet = page.getByTestId('item-entry-sheet')
  // Until the catalog loads the wizard answers 'Catalog is still loading…' (Dart parity), so tap again like a user would.
  await expect(async () => {
    await page.getByRole('button', { name: 'Add item' }).click()
    await expect(sheet).toBeVisible({ timeout: 1500 })
  }).toPass({ timeout: 20_000 })
  const box = sheet.getByPlaceholder('Search item (name, code, HSN)…')
  await box.fill(item)
  await page.getByRole('option', { name: new RegExp(item) }).first().click()
  await expect(sheet.getByLabel('Kg per bag')).toHaveValue('50')
  await page.waitForTimeout(700) // last-defaults lookup (300ms debounce) settles
  await sheet.getByLabel('No. of bags').fill(bags)
  await sheet.getByLabel('Purchase Rate (₹/kg)').fill(ratePerKg)
  await expect(sheet.getByTestId('line-preview')).toContainText('Line total ₹')
  await page.getByRole('button', { name: 'Save line' }).click()
  await expect(page.getByTestId('wizard-line').filter({ hasText: item })).toBeVisible()
}
/** Phone walks Party → Items → Review; tablet/desktop save from the single page (with confirm). */
async function saveFromWizard(page: Page) {
  if (isPhone()) {
    await page.getByRole('button', { name: 'Review purchase →' }).click()
    await expect(page.getByTestId('wizard-review')).toBeVisible()
    await page.getByRole('button', { name: /^Save( changes)?$/ }).click()
  } else {
    await page.getByRole('button', { name: /^Save( changes)?$/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  }
}

test('new purchase: supplier + bag line → server totals → saved sheet → detail', async ({ page }) => {
  const supplier = uniq('Wizard Traders')
  const ref = await createSupplierAndItem(s, supplier, `${uniq('RICE')} 50KG`)
  await openNew(page)
  await expect(page.getByTestId('wizard-human-id')).not.toHaveText('Auto')
  if (isPhone()) {
    await page.getByRole('button', { name: 'Continue →' }).click()
    await expect(page.getByTestId('supplier-field')).toContainText('Select a supplier.')
  }
  await pickSupplier(page, supplier)
  await page.getByLabel('Payment days').fill('7')
  await expect(page.getByText(/^Due: /)).toBeVisible()
  if (isPhone()) await page.getByRole('button', { name: 'Continue →' }).click()
  await addLine(page, ref.itemName, '10', '55')
  // 10 bags × 50 kg × ₹55 = ₹27,500 from POST /preview-lines
  await expect(page.getByTestId('wizard-grand-total')).toHaveText('₹27,500.00')
  await saveFromWizard(page)
  const savedSheet = page.getByTestId('purchase-saved-sheet')
  await expect(savedSheet).toContainText('Purchase saved')
  await expect(savedSheet).toContainText(supplier)
  await expect(savedSheet).toContainText('1 line(s)')
  await expect(savedSheet).toContainText('Has this shipment arrived at your warehouse?')
  await savedSheet.getByRole('button', { name: 'View purchase' }).click()
  await expect(page).toHaveURL(/\/purchase\/detail\//)
  const id = page.url().split('/').pop()!
  const p = await getPurchase(s, id)
  expect(p.supplier_id).toBe(ref.supplierId)
  expect(Number(p.total_amount)).toBe(27500)
  expect(p.payment_days).toBe(7)
})

test('duplicate purchase: 409 → "Save anyway" saves with force_duplicate', async ({ page }) => {
  const supplier = uniq('Dup Traders')
  const ref = await createSupplierAndItem(s, supplier, `${uniq('DAL')} 50KG`)
  await createPurchase(s, ref, { qty: 10 })
  await openNew(page)
  await pickSupplier(page, supplier)
  if (isPhone()) await page.getByRole('button', { name: 'Continue →' }).click()
  await addLine(page, ref.itemName, '10', '55')
  await saveFromWizard(page)
  const dlg = page.getByRole('dialog').filter({ hasText: 'Similar purchase already exists' })
  await expect(dlg).toBeVisible()
  await dlg.getByRole('button', { name: 'Save anyway' }).click()
  await expect(page.getByTestId('purchase-saved-sheet')).toContainText('Purchase saved')
  const rows = await call<{ id: string }[]>(`/v1/businesses/${s.businessId}/trade-purchases?supplier_id=${ref.supplierId}&limit=10`, { token: s.owner.access })
  expect(rows.length).toBe(2)
})

test('edit purchase: loads server data, saves changed terms via PUT', async ({ page }) => {
  const supplier = uniq('Edit Traders')
  const ref = await createSupplierAndItem(s, supplier, `${uniq('OIL')} 50KG`)
  const p = await createPurchase(s, ref, { qty: 4, paymentDays: 3 })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto(`/purchase/edit/${p.id}`)
  await expect(page.getByRole('heading', { name: /^Edit purchase/ })).toBeVisible()
  await expect(page.getByTestId('wizard-human-id')).toHaveText(p.human_id)
  await expect(page.getByTestId('supplier-field').getByRole('combobox')).toHaveValue(supplier)
  await expect(page.getByLabel('Payment days')).toHaveValue('3')
  await page.getByLabel('Payment days').fill('21')
  if (isPhone()) await page.getByRole('button', { name: 'Continue →' }).click()
  await expect(page.getByTestId('wizard-line')).toHaveCount(1)
  await saveFromWizard(page)
  await expect(page.getByTestId('purchase-saved-sheet')).toContainText('Purchase updated')
  const after = await getPurchase(s, p.id)
  expect(after.payment_days).toBe(21)
  expect(Number(after.total_amount)).toBe(Number(p.total_amount))
})

test('local draft: autosaves, shows resume notice, resumes and discards', async ({ page }) => {
  const supplier = uniq('Draft Traders')
  await createSupplierAndItem(s, supplier, `${uniq('SALT')} 50KG`)
  await openNew(page)
  await pickSupplier(page, supplier)
  await expect(page.getByTestId('draft-chip')).toHaveText('Saved')
  await page.reload()
  const notice = page.getByTestId('saved-draft-notice')
  await expect(notice).toContainText('You have a saved draft (')
  await notice.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByTestId('supplier-field').getByRole('combobox')).toHaveValue(supplier)
  await page.reload()
  await page.getByTestId('saved-draft-notice').getByRole('button', { name: 'Discard draft' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click()
  await expect(page.getByTestId('saved-draft-notice')).toBeHidden()
  await page.reload()
  await expect(page.getByTestId('purchase-wizard')).toBeVisible()
  await expect(page.getByTestId('saved-draft-notice')).toBeHidden()
})

test('purchase list shows the local WIP draft row and resumes it', async ({ page }) => {
  const supplier = uniq('Wip Traders')
  await createSupplierAndItem(s, supplier, `${uniq('JAGGERY')} 50KG`)
  await openNew(page)
  await pickSupplier(page, supplier)
  await expect(page.getByTestId('draft-chip')).toHaveText('Saved')
  await page.goto('/purchase')
  const row = page.getByTestId('local-wip-draft')
  await expect(row).toContainText('Draft')
  await expect(row).toContainText(supplier)
  await expect(row).toContainText(/Saved \w{3} \d+ · \d+:\d{2} (AM|PM)/)
  await row.click()
  await expect(page).toHaveURL(/\/purchase\/new\?resumeDraft=true/)
  await expect(page.getByTestId('supplier-field').getByRole('combobox')).toHaveValue(supplier)
  await expect(page.getByTestId('saved-draft-notice')).toBeHidden()
})

test('exit with unsaved changes asks to save the draft', async ({ page }) => {
  const supplier = uniq('Exit Traders')
  await createSupplierAndItem(s, supplier, `${uniq('ATTA')} 50KG`)
  await openNew(page)
  await pickSupplier(page, supplier)
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'Save your progress?' })
  await expect(dlg).toBeVisible()
  await dlg.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(/\/purchase\/new/)
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('dialog', { name: 'Save your progress?' }).getByRole('button', { name: 'Discard' }).click()
  await expect(page).toHaveURL(/\/purchase$/)
})

test('save without supplier is blocked', async ({ page }) => {
  await openNew(page)
  // Phone has no Save until the last step, so the supplier check blocks Continue there.
  await page.getByRole('button', { name: isPhone() ? 'Continue →' : 'Save', exact: true }).click()
  await expect(page.getByTestId('supplier-field')).toContainText('Select a supplier.')
  if (isPhone()) {
    await expect(page.getByRole('button', { name: 'Continue →' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add item' })).toHaveCount(0)
  } else await expect(page.getByRole('dialog')).toHaveCount(0)
})
