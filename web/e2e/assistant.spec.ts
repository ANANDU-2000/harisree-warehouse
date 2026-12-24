import { expect, test } from './fixtures'
import { call, createPurchase, createSupplierAndItem, getPurchase, seed, type Seeded } from './seed'

let s: Seeded
let supplier: string
let item: string

test.beforeAll(async () => {
  s = await seed()
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  supplier = `ASSTCO ${tag}`
  item = (await createSupplierAndItem(s, supplier, `ASSTITEM ${tag} 50KG`)).itemName
})

const propose = (args: Record<string, unknown>) =>
  call<{ confirm_token: string; summary: string }>(`/v1/businesses/${s.businessId}/agent/tools/create_purchase/call`, {
    method: 'POST', token: s.owner.access, body: JSON.stringify({ args }),
  })

async function chatReturns(page: import('@playwright/test').Page, p: { confirm_token: string; summary: string }) {
  await page.route('**/agent/chat', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/x-ndjson',
      body: [{ type: 'confirm', tool: 'create_purchase', summary: p.summary, confirm_token: p.confirm_token }, { type: 'done' }].map((e) => JSON.stringify(e)).join('\n') + '\n',
    }),
  )
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/assistant')
  await page.getByRole('textbox', { name: 'Message' }).fill('buy sugar')
  await page.getByRole('button', { name: /send/i }).click()
  await expect(page.getByTestId('assistant-confirm')).toBeVisible()
}

test('per-kg purchase card shows the real total, saves once, and says stock is not added yet', async ({ page }) => {
  const p = await propose({ supplier, lines: [{ item, qty: 50, unit: 'bag', rate: 42, rate_basis: 'per_kg' }] })
  expect(p.summary).toContain('per kg')
  expect(p.summary).toContain('105,000')
  await chatReturns(page, p)
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByText('Confirmed')).toBeVisible()
  await expect(page.getByText(/Saved. Stock changes only after the delivery is verified/)).toBeVisible()
})

test('a duplicate shows a plain message with Save anyway, and Save anyway saves', async ({ page }) => {
  const args = { supplier, invoice_number: `DUP-${Date.now()}`, lines: [{ item, qty: 3, unit: 'bag', rate: 2000, rate_basis: 'per_bag' }] }
  const first = await propose(args)
  await call(`/v1/businesses/${s.businessId}/agent/confirm`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ confirm_token: first.confirm_token }) })
  const again = await propose(args)
  await chatReturns(page, again)
  await page.getByRole('button', { name: 'Confirm' }).click()
  await expect(page.getByTestId('assistant-confirm-error')).toBeVisible()
  await expect(page.getByTestId('assistant-confirm-error')).not.toContainText('purchase_failed')
  await page.getByRole('button', { name: 'Save anyway' }).click()
  await expect(page.getByText('Confirmed')).toBeVisible()
})

async function chatReturnsCard(page: import('@playwright/test').Page, card: unknown) {
  await page.route('**/agent/chat', (r) =>
    r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: [{ type: 'card', tool: 'create_purchase', card }, { type: 'done' }].map((e) => JSON.stringify(e)).join('\n') + '\n' }),
  )
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/assistant')
  await page.getByRole('textbox', { name: 'Message' }).fill('buy sugar')
  await page.getByRole('button', { name: /send/i }).click()
  await expect(page.getByTestId('purchase-card')).toBeVisible()
}

const buildCard = (draft: Record<string, unknown>) =>
  call<Record<string, unknown>>(`/v1/businesses/${s.businessId}/agent/purchase-card`, { method: 'POST', token: s.owner.access, body: JSON.stringify(draft) })

test('a close item name shows choices, picking one fills the card, and Save saves it with the server total', async ({ page }) => {
  const partial = item.split(' ').slice(0, 2).join(' ')
  const card = await buildCard({ supplier, lines: [{ item: partial, qty: 10, unit: 'bag', rate: 42, rate_basis: 'per kg' }] })
  expect((card as { ready: boolean }).ready).toBe(false)
  await chatReturnsCard(page, card)
  await expect(page.getByTestId('card-save')).toBeDisabled()
  await page.getByTestId('card-item-0').getByRole('button', { name: item }).click()
  await expect(page.getByTestId('card-total')).toContainText('₹')
  await expect(page.getByTestId('card-save')).toBeEnabled()
  await page.getByTestId('card-save').click()
  await expect(page.getByText(/Saved. Stock changes only after the delivery is verified/)).toBeVisible()
})

test('Repeat last purchase builds a card from the supplier without typing the items', async ({ page }) => {
  const first = await propose({ supplier, invoice_number: `REP-${Date.now()}`, lines: [{ item, qty: 2, unit: 'bag', rate: 1900, rate_basis: 'per_bag' }] })
  await call(`/v1/businesses/${s.businessId}/agent/confirm`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ confirm_token: first.confirm_token }) })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/assistant')
  await page.getByTestId('attach-button').click()
  await page.getByTestId('assistant-repeat-toggle').click()
  await page.getByTestId('assistant-repeat-supplier').fill(supplier)
  await page.getByTestId('assistant-repeat').click()
  await expect(page.getByTestId('purchase-card')).toBeVisible()
  await expect(page.getByTestId('card-line-0')).toBeVisible()
})

test('live voice status: thinking while a turn runs, then speaking while a reply plays, with Stop', async ({ page }) => {
  await page.route('**/agent/chat', async (r) => {
    await new Promise((x) => setTimeout(x, 800))
    await r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: [{ type: 'text', text: 'Hello' }, { type: 'done' }].map((e) => JSON.stringify(e)).join('\n') + '\n' })
  })
  await page.addInitScript((t) => {
    localStorage.setItem('hx.refresh', t)
    // A reply that never finishes speaking, so the Speaking state can be seen and stopped.
    ;(globalThis as unknown as { speechSynthesis: unknown }).speechSynthesis = {
      speak: (u: { onstart?: () => void }) => u.onstart?.(),
      cancel: () => undefined,
    }
  }, s.owner.refresh)
  await page.goto('/assistant')
  await page.getByRole('textbox', { name: 'Message' }).fill('hi')
  await page.getByRole('button', { name: /send/i }).click()
  await expect(page.getByTestId('thinking-bubble')).toBeVisible()
  await page.getByRole('button', { name: 'Read aloud' }).click()
  await expect(page.getByTestId('voice-status')).toHaveAttribute('data-state', 'speaking')
  await page.getByTestId('voice-stop').click()
  await expect(page.getByTestId('voice-status')).toHaveCount(0)
})

const ndjson = (events: unknown[]) => events.map((e) => JSON.stringify(e)).join('\n') + '\n'

test('composer: Shift+Enter makes a new line, Enter sends, and the box grows', async ({ page }) => {
  let sent = ''
  await page.route('**/agent/chat', (r) => { sent = r.request().postData() ?? ''; return r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson([{ type: 'text', text: 'ok' }, { type: 'done' }]) }) })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/assistant')
  const box = page.getByRole('textbox', { name: 'Message' })
  await expect(box).toHaveAttribute('placeholder', 'Ask or tell me anything')
  const h0 = (await box.boundingBox())!.height
  await box.fill('line one')
  await box.press('Shift+Enter')
  await box.pressSequentially('line two')
  await box.press('Shift+Enter')
  await box.pressSequentially('line three')
  expect((await box.boundingBox())!.height).toBeGreaterThan(h0)
  await box.press('Enter')
  await expect(page.getByText('ok', { exact: true })).toBeVisible()
  expect(sent).toContain('line one\\nline two\\nline three')
})

test('the + menu offers the bill scanner, starting and repeating a purchase; the page has a language switch and no search, bell or alerts', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/assistant')
  await page.getByTestId('attach-button').click()
  await expect(page.getByRole('menuitem', { name: /Photo of notebook or bill/ })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('attach-menu')).toHaveCount(0)
  await page.getByTestId('attach-button').click()
  await page.getByRole('menuitem', { name: /Start a purchase/ }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('I bought ')
  await expect(page.getByTestId('lang-switch').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Auto', exact: true })).toHaveCount(0)
  await expect(page.getByTestId('assistant-page').getByRole('link', { name: /Notifications|Search/ })).toHaveCount(0)
  const line = (await page.getByTestId('chat-composer').boundingBox())!
  expect(line.height).toBeLessThanOrEqual(56) // one slim line
})

const REPORT = {
  topic: 'purchases', title: 'Purchases', period: '01 Dec to 24 Dec 2026', say: { en: 'This month you bought for ₹1,05,000 in 2 purchases.', ml: 'x' },
  metrics: [{ label: 'Total', value: 105000, kind: 'money', change: 18 }, { label: 'Purchases', value: 2, kind: 'count' }],
  trend: { title: 'Spend over time', kind: 'money', points: [{ label: '01 Dec', value: 5000 }, { label: '02 Dec', value: 100000 }] },
  bars: { title: 'Biggest items', kind: 'money', items: [{ id: 'a', label: 'A VERY LONG ITEM NAME THAT DOES NOT FIT ON A PHONE SCREEN 50KG', value: 90000 }, { id: 'b', label: 'JAYA RICE', value: 15000 }] },
  rows: [{ id: 'r', title: 'SUGAR M30', sub: 'Order 5 bags or more', value: 0, unit: 'bags', kind: 'qty', tone: 'bad', status: 'Out', to: '/stock' }], action: { label: 'Open full report', to: '/reports' },
}

test('a report answer shows its sentence once, big numbers, a chart, bars and rows, and nothing is cut off', async ({ page }) => {
  await page.route('**/agent/chat', (r) => r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson([{ type: 'tool', tool: 'report' }, { type: 'data', tool: 'report', data: REPORT }, { type: 'text', text: REPORT.say.en }, { type: 'done' }]) }))
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/assistant')
  await page.getByTestId('assistant-suggestions').getByRole('button').first().click()
  const card = page.getByTestId('report')
  await expect(card.getByTestId('report-say')).toHaveText(REPORT.say.en)
  await expect(page.getByText(REPORT.say.en)).toHaveCount(1)
  await expect(card.getByTestId('report-metrics')).toContainText('₹1,05,000')
  await expect(card.getByTestId('report-metrics')).toContainText('18% more')
  await expect(card.getByRole('img', { name: /Spend over time/ })).toBeVisible()
  await card.getByRole('tab', { name: 'Items' }).click() // one part at a time, so the answer fits one screen
  await expect(card.getByTestId('report-bars').or(card.getByTestId('report-rows')).first()).toContainText('JAYA RICE')
  const cut = await page.evaluate(() => {
    const g = globalThis as unknown as { document: { querySelectorAll(q: string): ArrayLike<{ getBoundingClientRect(): { width: number; right: number } }> }; innerWidth: number }
    return Array.from(g.document.querySelectorAll('[data-testid=report] *')).filter((e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > g.innerWidth + 1).length
  })
  expect(cut).toBe(0)
  await page.reload() // kept with the chat
  await expect(page.getByTestId('report-say')).toHaveText(REPORT.say.en)
})

test('a report opens for other days without AI, and the shares can be seen as a pie', async ({ page }) => {
  const asked: Record<string, unknown>[] = []
  const long = { ...REPORT, dates: { key: 'month', from: '2026-12-01', to: '2026-12-24' }, again: { topic: 'purchases' }, open: 'bars', bars: { ...REPORT.bars, tab: 'Items', total: 105000 } }
  await page.route('**/agent/chat', (r) => r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson([{ type: 'tool', tool: 'report' }, { type: 'data', tool: 'report', data: long }, { type: 'text', text: REPORT.say.en }, { type: 'done' }]) }))
  await page.route('**/agent/tools/report/call', (r) => {
    const { args } = r.request().postDataJSON() as { args: Record<string, string> }
    asked.push(args)
    const key = args.period ?? 'custom'
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok', result: { ...long, period: key, dates: { ...long.dates, key }, say: { en: `Answer for ${key}.`, ml: 'x' } } }) })
  })
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/assistant')
  await page.getByTestId('assistant-suggestions').getByRole('button').first().click()
  const card = page.getByTestId('report')
  await expect(card.getByRole('button', { name: 'Month', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await card.getByRole('button', { name: 'Pie', exact: true }).click()
  await expect(card.getByRole('img', { name: /Biggest items.*86%.*JAYA RICE 14%/ })).toBeVisible()
  await expect(card.getByTestId('report-bars')).toContainText('14%')
  await card.getByRole('button', { name: 'Today', exact: true }).click()
  await expect(card.getByTestId('report-say')).toHaveText('Answer for today.')
  await card.getByRole('button', { name: 'Choose days' }).click()
  await page.getByLabel('From').fill('2026-12-01')
  await page.getByLabel('To', { exact: true }).fill('2026-12-15')
  await page.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(card.getByTestId('report-say')).toHaveText('Answer for custom.')
  expect(asked).toEqual([{ topic: 'purchases', period: 'today' }, { topic: 'purchases', date_from: '2026-12-01', date_to: '2026-12-15' }])
  const wide = await page.evaluate(() => { const d = (globalThis as unknown as { document: { documentElement: { scrollWidth: number; clientWidth: number } } }).document.documentElement; return d.scrollWidth - d.clientWidth })
  expect(wide).toBeLessThanOrEqual(0)
  await page.screenshot({ path: `test-results/report-${test.info().project.name}.png` })
})

test('a stock answer is drawn as a card with the numbers from the server', async ({ page }) => {
  await page.route('**/agent/chat', (r) =>
    r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson([
      { type: 'tool', tool: 'stock_of' },
      { type: 'data', tool: 'stock_of', data: { items: [{ id: 'abc', name: 'RICE CARD TEST', current_stock: 12, unit: 'bag', reorder_level: 20 }] } },
      { type: 'text', text: 'Rice is low.' }, { type: 'done' },
    ]) }),
  )
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/assistant')
  await page.getByRole('textbox', { name: 'Message' }).fill('rice stock')
  await page.getByRole('button', { name: /send/i }).click()
  await expect(page.getByTestId('data-card-stock')).toContainText('RICE CARD TEST')
  await expect(page.getByTestId('data-card-stock')).toContainText('12 bag')
})

test('answers get follow-up chips under the newest card, and three suggestions sit under a greeting', async ({ page }) => {
  let turn = 0
  await page.route('**/agent/chat', (r) =>
    r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ++turn > 1 ? ndjson([{ type: 'text', text: 'Plain answer.' }, { type: 'done' }]) : ndjson([
      { type: 'tool', tool: 'low_stock' },
      { type: 'data', tool: 'low_stock', data: { count: 1, out_of_stock: 0, items: [{ id: 'x1', name: 'SUGAR FOLLOW', current_stock: 1, unit: 'bag', reorder_level: 5 }] } },
      { type: 'text', text: 'One item is low.' }, { type: 'done' },
    ]) }),
  )
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/assistant')
  await expect(page.getByTestId('assistant-greeting')).toContainText('How can I help')
  await expect(page.getByTestId('assistant-suggestions').getByRole('button')).toHaveCount(3)
  await page.getByTestId('assistant-suggestions').getByRole('button').first().click()
  await expect(page.getByTestId('data-card-low-stock')).toBeVisible()
  await expect(page.getByTestId('follow-ups')).toBeVisible()
  await page.getByRole('button', { name: 'Show recent purchases' }).click()
  await expect(page.getByTestId('follow-ups')).toHaveCount(0) // the newest turn replaced the old chips
})

test('the conversation is kept after a reload, and New chat clears it', async ({ page }) => {
  await page.route('**/agent/chat', (r) =>
    r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: [{ type: 'text', text: 'You have 5 bags.' }, { type: 'done' }].map((e) => JSON.stringify(e)).join('\n') + '\n' }),
  )
  await page.addInitScript((t) => { if (!localStorage.getItem('hx.refresh')) localStorage.setItem('hx.refresh', t) }, s.owner.refresh)
  await page.goto('/assistant')
  await page.getByRole('textbox', { name: 'Message' }).fill('how much sugar')
  await page.getByRole('button', { name: /send/i }).click()
  await expect(page.getByText('You have 5 bags.')).toBeVisible()
  await page.reload()
  await expect(page.getByText('how much sugar')).toBeVisible()
  await expect(page.getByText('You have 5 bags.')).toBeVisible()
  await page.getByTestId('assistant-menu').click()
  await page.getByTestId('assistant-new-chat').click()
  await expect(page.getByText('You have 5 bags.')).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('how much sugar')).toHaveCount(0)
})

async function clearServerChats() {
  const base = `/v1/businesses/${s.businessId}/agent/chats`
  for (const c of await call<{ id: string }[]>(base, { token: s.owner.access })) await call(`${base}/${c.id}`, { method: 'DELETE', token: s.owner.access })
}

test('History lists earlier chats; opening one restores it and a chat can be deleted', async ({ page }) => {
  await clearServerChats()
  const reply = (text: string) => (r: import('@playwright/test').Route) =>
    r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: [{ type: 'text', text }, { type: 'done' }].map((e) => JSON.stringify(e)).join('\n') + '\n' })
  await page.addInitScript((t) => { if (!localStorage.getItem('hx.refresh')) localStorage.setItem('hx.refresh', t) }, s.owner.refresh)
  await page.goto('/assistant')
  const box = page.getByRole('textbox', { name: 'Message' })
  await page.route('**/agent/chat', reply('Answer ONE'))
  await box.fill('first question')
  await page.getByRole('button', { name: /send/i }).click()
  await expect(page.getByText('Answer ONE')).toBeVisible()
  await page.getByTestId('assistant-menu').click()
  await page.getByTestId('assistant-new-chat').click()
  await expect(page.getByText('Answer ONE')).toHaveCount(0)
  await page.unroute('**/agent/chat')
  await page.route('**/agent/chat', reply('Answer TWO'))
  await box.fill('second question')
  await page.getByRole('button', { name: /send/i }).click()
  await expect(page.getByText('Answer TWO')).toBeVisible()

  await page.getByTestId('assistant-menu').click()
  await page.getByTestId('assistant-history').click()
  const items = page.getByTestId('history-item')
  await expect(items).toHaveCount(2)
  await expect(items.first()).toContainText('second question')
  await items.nth(1).click()
  await expect(page.getByTestId('history-panel')).toHaveCount(0)
  await expect(page.getByText('Answer ONE')).toBeVisible()
  await expect(page.getByText('Answer TWO')).toHaveCount(0)

  await page.getByTestId('assistant-menu').click()
  await page.getByTestId('assistant-history').click()
  await page.getByRole('button', { name: /Delete chat: second question/ }).click()
  await expect(page.getByTestId('history-item')).toHaveCount(1)
  await page.getByTestId('history-close').click()
  await page.reload()
  await expect(page.getByText('Answer ONE')).toBeVisible()
})

test('chats are saved on the server: they come back on a device with no local copy, and delete removes them there', async ({ page }) => {
  await clearServerChats()
  await page.route('**/agent/chat', (r) =>
    r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: [{ type: 'text', text: 'Server copy reply' }, { type: 'done' }].map((e) => JSON.stringify(e)).join('\n') + '\n' }),
  )
  await page.addInitScript((t) => { localStorage.setItem('hx.refresh', t) }, s.owner.refresh)
  await page.goto('/assistant')
  const saved = page.waitForResponse((r) => r.url().includes('/agent/chats/') && r.request().method() === 'PUT' && r.ok())
  await page.getByRole('textbox', { name: 'Message' }).fill('keep this on the server')
  await page.getByRole('button', { name: /send/i }).click()
  await saved
  const list = await call<{ id: string; title: string }[]>(`/v1/businesses/${s.businessId}/agent/chats`, { token: s.owner.access })
  expect(list.map((c) => c.title)).toContain('keep this on the server')

  // another device: no local history at all
  await page.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('harisree.assistant.chats')).forEach((k) => localStorage.removeItem(k)) })
  await page.reload()
  await expect(page.getByText('keep this on the server')).toHaveCount(0)
  await page.getByTestId('assistant-menu').click()
  await page.getByTestId('assistant-history').click()
  await page.getByTestId('history-item').filter({ hasText: 'keep this on the server' }).click()
  await expect(page.getByText('Server copy reply')).toBeVisible()

  await page.getByTestId('assistant-menu').click()
  await page.getByTestId('assistant-history').click()
  await page.getByRole('button', { name: /Delete chat: keep this on the server/ }).click()
  await expect.poll(async () => (await call<{ title: string }[]>(`/v1/businesses/${s.businessId}/agent/chats`, { token: s.owner.access })).length).toBe(0)
})

test('the chat fills the width beside the menu, and only the chat scrolls', async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  const desktop = test.info().project.name === 'desktop'
  if (desktop) await page.setViewportSize({ width: 1265, height: 600 }) // a small laptop window
  await page.goto('/assistant')
  await expect(page.getByTestId('assistant-greeting')).toBeVisible()
  const m = await page.evaluate(() => {
    const d = (globalThis as unknown as { document: { documentElement: { scrollHeight: number; clientHeight: number; clientWidth: number } } }).document.documentElement
    return { extra: d.scrollHeight - d.clientHeight, width: d.clientWidth }
  })
  const box = (await page.getByTestId('assistant-page').boundingBox())!
  expect(m.width - (box.x + box.width)).toBeLessThanOrEqual(24)
  if (!desktop) return
  expect(m.extra).toBe(0)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeInViewport({ ratio: 1 })
})

test('the change form: old and new, a wrong amount is told, a pick by hand, one save', async ({ page }) => {
  const post = <T,>(path: string, body: unknown) => call<T>(`/v1/businesses/${s.businessId}${path}`, { method: 'POST', token: s.owner.access, body: JSON.stringify(body) })
  const ref = await createSupplierAndItem(s, `CHG ${Date.now()}`, `CHGITEM ${Date.now()} 50KG`)
  const bill = await createPurchase(s, ref, { qty: 10 })
  let next: unknown
  await page.route('**/agent/chat', (r) => r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: [{ type: 'card', tool: 'x', card: next, say: 'Please check.' }, { type: 'done' }].map((e) => JSON.stringify(e)).join('\n') + '\n' }))
  await page.addInitScript((t) => localStorage.setItem('hx.refresh', t), s.owner.refresh)
  await page.goto('/assistant')
  const form = page.getByTestId('change-card').last()
  const ask = async (action: string, said: Record<string, unknown>) => {
    next = await post('/agent/change-card', { action, said })
    await page.getByRole('textbox', { name: 'Message' }).fill('do it')
    await page.getByRole('button', { name: /send/i }).click()
    await expect(form).toBeVisible()
  }
  const look = async (name: string) => {
    expect(await form.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
    await form.screenshot({ path: `test-results/change-${name}-${test.info().project.name}.png` })
  }
  await ask('supplier_payment', { bill: bill.human_id, amount: 99999999 })
  await expect(form).toContainText('More than the balance')
  await expect(page.getByTestId('change-card-save')).toBeDisabled()
  await page.getByTestId('change-amount').fill('500')
  await expect(page.getByTestId('change-card-save')).toBeEnabled()
  await look('pay')
  await page.getByTestId('change-card-save').dblclick()
  await expect(page.getByText(/₹500 is written for/)).toBeVisible()
  expect(Number((await getPurchase(s, bill.id)).paid_amount)).toBe(500)

  await ask('edit_purchase', { bill: bill.human_id, qty: 12 })
  await expect(form).toContainText('Now 10')
  await look('edit')
  await page.getByTestId('change-card-save').click()
  await expect(page.getByText(/is changed\. Total/)).toBeVisible()

  await ask('create_supplier', { name: `New House ${Date.now()}` })
  await expect(form).toContainText('Which place?')
  await page.getByTestId('change-place').fill('Kochi')
  await expect(form.getByText('Checking…')).toHaveCount(0)
  await expect(page.getByTestId('change-card-save')).toBeEnabled()
  await look('supplier')

  await ask('receive_goods', { bill: bill.human_id, lines: [{ received: 11 }] })
  await expect(form).toContainText('short')
  await look('receive')

  await ask('cancel_purchase', { bill: bill.human_id, reason: 'Wrong bill' })
  await look('cancel')
  await form.getByRole('button', { name: 'Keep the bill' }).click()
  await expect(page.getByText('Cancelled. Nothing was saved.')).toBeVisible()
  expect((await getPurchase(s, bill.id)).status).not.toBe('cancelled')
})
