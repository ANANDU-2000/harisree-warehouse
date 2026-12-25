/// <reference lib="dom" />
import type { Page, WebSocketRoute } from '@playwright/test'
import { expect, test } from './fixtures'
import { call, createSupplierAndItem, seed, type Seeded } from './seed'

let s: Seeded
let supplier: string
let item: string
test.beforeAll(async () => {
  s = await seed()
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  supplier = `TALKCO ${tag}`
  item = (await createSupplierAndItem(s, supplier, `TALKITEM ${tag} 50KG`)).itemName
})

type Msg = { setup?: unknown; clientContent?: unknown; toolResponse?: { functionResponses: { response: Record<string, unknown> }[] }; realtimeInput?: { text?: string; audio?: unknown } }
/** Google's side of the talk, played by the test. Our own server is the real one. */
class Voice {
  ws: WebSocketRoute | null = null
  got: Msg[] = []
  sockets = 0
  private send(m: unknown) { this.ws!.send(JSON.stringify(m)) }
  hear(text: string) { this.send({ serverContent: { inputTranscription: { text } } }) }
  say(text: string, seconds = 0.4) {
    this.send({ serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.alloc(Math.round(24000 * seconds) * 2, 1).toString('base64'), mimeType: 'audio/pcm;rate=24000' } }] }, outputTranscription: { text } } })
    this.send({ serverContent: { turnComplete: true } })
  }
  cut() { this.send({ serverContent: { interrupted: true } }) }
  resume(newHandle: string) { this.send({ sessionResumptionUpdate: { newHandle, resumable: true } }) }
  goAway() { this.send({ goAway: { timeLeft: '5s' } }) }
  async tool(name: string, args: Record<string, unknown> = {}) {
    const n = this.got.filter((m) => m.toolResponse).length
    this.send({ toolCall: { functionCalls: [{ id: `c${n}`, name, args }] } })
    await expect.poll(() => this.got.filter((m) => m.toolResponse).length, { timeout: 10_000 }).toBe(n + 1)
    return this.got.filter((m) => m.toolResponse)[n]!.toolResponse!.functionResponses[0]!.response
  }
}
async function prepare(page: Page, token = s.owner.refresh, left = 1800) {
  const v = new Voice()
  await page.addInitScript((t) => {
    if (!localStorage.getItem('hx.refresh')) localStorage.setItem('hx.refresh', t)
    const w = window as unknown as { micOn: number }
    w.micOn = 0
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext(), dest = ctx.createMediaStreamDestination(), track = dest.stream.getTracks()[0]!, end = track.stop.bind(track)
      w.micOn++
      let on = true
      track.stop = () => { if (on) { on = false; w.micOn-- } end() }
      return dest.stream
    }
  }, token)
  await page.route('**/agent/live-token', (r) => r.fulfill({ json: { on: true, token: 'one-time', url: 'wss://voice.test/live', model: 'models/x', session_id: '00000000-0000-4000-8000-000000000001', seconds_left: left } }))
  await page.route('**/agent/live-beat', (r) => r.fulfill({ json: { seconds_left: left } }))
  await page.routeWebSocket(/voice\.test/, (ws) => {
    v.ws = ws
    v.sockets++
    ws.onMessage((raw) => { const m = JSON.parse(String(raw)) as Msg; if (m.setup) ws.send(JSON.stringify({ setupComplete: {} })); else if (!m.realtimeInput?.audio) v.got.push(m) })
  })
  return v
}
const panel = (page: Page) => page.getByTestId('live-panel')
/** The 0.4 s of speech has been played to its end, also on a busy computer. */
const readOut = (page: Page) => page.waitForTimeout(2000)
const micOn = (page: Page) => page.evaluate(() => (window as unknown as { micOn: number }).micOn)
async function talk(page: Page) {
  await page.getByTestId('advisor-circle').click()
  await expect(panel(page)).toHaveAttribute('data-phase', 'listening', { timeout: 10_000 })
}
const bills = async () => (await call<{ items?: unknown[] } | unknown[]>(`/v1/businesses/${s.businessId}/trade-purchases?limit=50`, { token: s.owner.access }).then((r) => (Array.isArray(r) ? r : r.items ?? []))).length

test('new items by voice: a group fills in, one yes saves all, Undo takes them back', async ({ page }) => {
  const v = await prepare(page)
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const saved = async () => (await call<{ name: string }[]>(`/v1/businesses/${s.businessId}/catalog-items?per_page=500`, { token: s.owner.access })).filter((i) => i.name.includes(tag)).length
  await page.goto('/home')
  await talk(page)
  const form = page.getByTestId('item-card')
  v.hear(`new item kolam ${tag} in five, ten and twenty five kg`)
  const a = await v.tool('item_form', { lines: [5, 10, 25].map((size) => ({ name: `KOLAM ${tag}`, unit: 'bag', size })), subcategory: 'nothing like this' })
  expect(a.read_back).toBeUndefined()
  await expect(form).toContainText('3 new items')
  await expect(form).toContainText(`KOLAM ${tag} 25KG`)
  await form.getByTestId('new-line-0').getByRole('button').first().click() // and by hand
  await form.getByTestId('new-type-0').getByRole('button').first().click()
  await form.locator('select').selectOption({ index: 1 })
  await page.screenshot({ path: `test-results/items-${test.info().project.name}.png` })
  v.hear('put them all in general')
  const b = await v.tool('item_form', { subcategory: 'General', lines: [{ line: 3, buy: 1000, sell: 1100 }] })
  expect(String(b.read_back)).toContain('3 new items')
  await expect(form).toContainText('buy ₹1,000')
  const wide = await form.evaluate((e) => e.scrollWidth - e.clientWidth)
  expect(wide).toBeLessThanOrEqual(0)
  v.say(String(b.read_back))
  await page.waitForTimeout(1300)
  v.hear('yes save')
  const r = await v.tool('save_now')
  expect(r.saved, JSON.stringify(r)).toBe(true)
  expect(await saved()).toBe(3)
  await page.getByTestId('live-undo').click()
  await expect(page.getByTestId('live-saved')).toContainText('were not kept')
  expect(await saved()).toBe(0)
})

test('a photo in the talk: the forms open one by one, a spoken yes saves the first and Undo stays', async ({ page }) => {
  const v = await prepare(page)
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const post = <T,>(path: string, body: unknown) => call<T>(`/v1/businesses/${s.businessId}${path}`, { method: 'POST', token: s.owner.access, body: JSON.stringify(body) })
  const card = (n: string) => post('/agent/item-card', { said: {}, draft: { lines: [{ name: `${n} ${tag}`, unit: 'bag', size: 25, type: 'General' }] } })
  const steps = [{ kind: 'items', card: await card('PHOTO ONE') }, { kind: 'items', card: await card('PHOTO TWO') }]
  await page.route('**/agent/photo', (r) => r.fulfill({ json: { steps, known: [] } }))
  await page.goto('/home')
  await talk(page)
  await page.getByTestId('live-photo').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') })
  const form = page.getByTestId('item-card')
  await expect(form).toContainText(`PHOTO ONE ${tag} 25KG`)
  v.say('New item. Shall I save it?')
  await page.waitForTimeout(1300)
  v.hear('yes save')
  const r = await v.tool('save_now')
  expect(r.saved, JSON.stringify(r)).toBe(true)
  await expect(form).toContainText(`PHOTO TWO ${tag} 25KG`)
  await expect(page.getByTestId('live-undo')).toBeVisible()
  await form.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('live-panel')).toHaveCount(0)
})

test('the form fills while I talk; only a yes after the read-back saves, once, and Undo takes it back', async ({ page }) => {
  const v = await prepare(page)
  const before = await bills()
  await page.goto('/home')
  await talk(page)
  const form = page.getByTestId('purchase-card')
  v.hear(`bought ten bags of ${item}`)
  const first = await v.tool('purchase_form', { lines: [{ item, qty: 10, unit: 'bag' }] })
  expect(first.read_back).toBeUndefined()
  await expect(form).toContainText('10 bags')
  await expect(form.locator('.field-asked').first()).toBeVisible() // what is missing glows
  v.say('Which supplier, and what rate?')
  v.hear(`from ${supplier}, two thousand a bag`)
  const full = await v.tool('purchase_form', { supplier, lines: [{ line: 1, rate: 2000, rate_basis: 'per_bag' }] })
  expect(full.read_back).toBeUndefined() // the selling rate is asked for first
  expect(String(full.ask)).toContain('the selling rate')
  v.say('And the selling rate?')
  v.hear('two thousand one hundred')
  const extra = await v.tool('purchase_form', { lines: [{ line: 1, selling_rate: 2100 }] })
  expect(String(extra.ask_once)).toContain('Any broker, payment days, discount or commission?') // one time, all together
  expect(extra.read_back).toBeUndefined()
  v.say(String(extra.ask_once))
  v.hear('no, nothing')
  const both = await v.tool('purchase_form', { no_extras: true })
  expect(String(both.read_back)).toContain('purchase rate ₹2,000 per bag, selling rate ₹2,100 per bag')
  expect(String(both.read_back)).toContain('20,000')
  await expect(page.getByTestId('card-buy-0')).toContainText('₹2,000')
  await expect(page.getByTestId('card-selling-0')).toContainText('₹2,100')
  await expect(page.getByTestId('card-total')).toContainText('₹20,000')
  await expect(form).toContainText(supplier)

  v.hear('yes') // before it was read out
  expect(await v.tool('save_now')).toMatchObject({ saved: false })
  expect(await bills()).toBe(before)
  v.say('Twenty thousand in total. Shall I save it?')
  await readOut(page)
  v.hear('make it twelve bags')
  await v.tool('purchase_form', { lines: [{ line: 1, qty: 12 }] })
  await expect(page.getByTestId('card-total')).toContainText('₹24,000')
  v.hear(' yes') // changed since the last read-back
  expect(await v.tool('save_now')).toMatchObject({ saved: false })
  expect(await bills()).toBe(before)
  v.say('Twenty four thousand in total. Shall I save it?')
  await readOut(page)
  v.hear('yes, save it')
  const done = await v.tool('save_now')
  expect(done, JSON.stringify(done)).toMatchObject({ saved: true })
  expect(await v.tool('save_now')).not.toMatchObject({ saved: true })
  expect(await bills()).toBe(before + 1)
  await expect(form).toHaveCount(0)
  await expect(page.getByTestId('live-saved')).toContainText('Saved')
  await page.getByTestId('live-undo').click()
  await expect(page.getByTestId('live-saved')).toContainText('Taken back')
  expect(await bills()).toBe(before)
  await page.getByTestId('live-close').click()
  await expect(panel(page)).toHaveCount(0)
  await expect.poll(() => micOn(page)).toBe(0)
})

test('the voice says "saved" and saves nothing: after a clear yes the app saves by itself, without a yes nothing is saved', async ({ page }) => {
  const v = await prepare(page)
  const before = await bills()
  const told = (words: string) => expect.poll(() => v.got.map((m) => m.realtimeInput?.text ?? '').join(' ')).toContain(words)
  await page.goto('/home')
  await talk(page)
  v.hear(`bought seven bags of ${item} from ${supplier} at two thousand, selling two thousand one hundred per bag, nothing else`)
  const form = await v.tool('purchase_form', { supplier, no_extras: true, lines: [{ item, qty: 7, unit: 'bag', rate: 2000, selling_rate: 2100 }] })
  expect(String(form.read_back)).toContain('₹2,000 per bag') // "per bag" was said, so it is not asked
  v.say('It is saved.')
  await told('nothing is saved yet')
  expect(await bills()).toBe(before)
  v.say('Fourteen thousand in total. Shall I save it?')
  await readOut(page)
  v.hear('yes, save it')
  v.say('Saved. The bill is done.')
  await told('The app has saved it now')
  await expect(page.getByTestId('live-saved')).toContainText('Saved')
  expect(await bills()).toBe(before + 1)
  v.say('Saved. Anything else?') // now it is true
  await expect(panel(page)).toContainText('Anything else?')
  expect(await bills()).toBe(before + 1)
})

test('a value changed by hand reaches the voice, the old yes no longer counts, and Save on the screen works', async ({ page }) => {
  const v = await prepare(page)
  const before = await bills()
  await page.goto('/home')
  await talk(page)
  v.hear('buy')
  await v.tool('purchase_form', { supplier, lines: [{ item, qty: 5, unit: 'bag', rate: 2000, rate_basis: 'per_bag', no_selling_rate: true }], no_extras: true })
  v.say('Ten thousand. Shall I save it?')
  await page.getByTestId('card-line-0').getByRole('button', { name: /^Quantity/ }).click()
  await page.getByTestId('card-qty-0').fill('13')
  await page.getByTestId('card-qty-0').press('Enter')
  await expect(page.getByTestId('card-total')).toContainText('₹26,000')
  await expect.poll(() => v.got.some((m) => m.realtimeInput?.text?.includes('changed the form by hand'))).toBe(true)
  v.hear('yes')
  expect(await v.tool('save_now')).toMatchObject({ saved: false })
  expect(await bills()).toBe(before)
  await page.getByTestId('card-save').click()
  await expect(page.getByTestId('live-saved')).toContainText('Saved')
  expect(await bills()).toBe(before + 1)
})

test('a strange price cannot be saved by voice; the form asks for a tap', async ({ page }) => {
  const v = await prepare(page)
  const buy = await call<{ confirm_token: string }>(`/v1/businesses/${s.businessId}/agent/tools/create_purchase/call`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ args: { supplier, lines: [{ item, qty: 1, unit: 'bag', rate: 2000, rate_basis: 'per_bag' }], invoice_number: `ODD-${Date.now()}` } }) })
  await call(`/v1/businesses/${s.businessId}/agent/confirm`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ confirm_token: buy.confirm_token }) })
  const before = await bills()
  await page.goto('/home')
  await talk(page)
  v.hear('buy')
  const r = await v.tool('purchase_form', { supplier, lines: [{ item, qty: 5, unit: 'bag', rate: 20, rate_basis: 'per_bag' }] })
  expect(r.needs_tap).toBeTruthy()
  await expect(page.getByTestId('card-needs-tap')).toBeVisible()
  v.say('Please check the price.')
  await page.waitForTimeout(600)
  v.hear('yes save')
  expect(await v.tool('save_now')).not.toMatchObject({ saved: true })
  expect(await bills()).toBe(before)
})

test('counting by voice changes Physical only, after a yes', async ({ page }) => {
  const v = await prepare(page)
  await page.goto('/stock')
  await talk(page)
  v.hear('there are 9 bags')
  const r = await v.tool('count_stock', { item, qty: 9 })
  expect(String(r.read_back)).toContain('9 bags')
  await expect(page.getByTestId('live-count')).toContainText('9 bags')
  v.say('Nine bags. Shall I save it?')
  await readOut(page)
  v.hear('yes')
  const done = await v.tool('save_now')
  if (r.needs_tap) await page.getByTestId('live-count-save').click()
  else expect(done).toMatchObject({ saved: true })
  await expect(page.getByTestId('live-saved')).toContainText('9')
})

test('the talk goes on when the page changes, is told what page it is on, and lost connections switch the mic off', async ({ page }, info) => {
  const v = await prepare(page, s.owner.refresh, 240)
  await page.goto('/home')
  await talk(page)
  await expect(page.getByTestId('live-left')).toHaveText('4 min left today')
  v.hear('hello')
  v.say('Hello.')
  await expect(page.getByTestId('live-reply')).toHaveText('Hello.')
  if (info.project.name === 'phone') {
    await page.getByRole('button', { name: 'Make small, keep talking' }).click()
    await expect(page.getByTestId('advisor-circle')).toHaveAttribute('data-phase', /listening|speaking/)
  }
  await page.getByRole('link', { name: 'Purchases' }).first().click()
  await expect(page).toHaveURL(/\/purchase$/)
  expect(await micOn(page)).toBe(1)
  expect(v.sockets).toBe(1)
  if (info.project.name === 'phone') await page.getByTestId('advisor-circle').click()
  await expect(panel(page)).toBeVisible()
  await page.unroute('**/agent/live-token')
  await page.route('**/agent/live-token', (r) => r.fulfill({ json: { on: false } }))
  await v.ws!.close()
  await expect(page.getByTestId('live-state')).toContainText('connection was lost')
  await expect.poll(() => micOn(page)).toBe(0)
})

test('a broken line is opened again by itself: the form stays, the old yes does not count, one microphone', async ({ page }) => {
  const v = await prepare(page)
  const before = await bills()
  await page.goto('/home')
  await talk(page)
  v.hear('buy')
  const full = await v.tool('purchase_form', { supplier, lines: [{ item, qty: 6, unit: 'bag', rate: 2000, rate_basis: 'per_bag', no_selling_rate: true }], no_extras: true })
  expect(full.read_back).toBeTruthy()
  v.say('Twelve thousand. Shall I save it?')
  await readOut(page)
  v.resume('talk-1')
  const asked = page.waitForRequest('**/agent/live-token')
  await v.ws!.close()
  expect((await asked).postDataJSON()).toMatchObject({ session_id: '00000000-0000-4000-8000-000000000001', resume: 'talk-1' })
  await expect.poll(() => v.sockets).toBe(2)
  await expect(panel(page)).toHaveAttribute('data-phase', 'listening', { timeout: 10_000 })
  await expect(page.getByTestId('card-total')).toContainText('₹12,000')
  expect(await micOn(page)).toBe(1)
  await expect.poll(() => v.got.some((m) => m.realtimeInput?.text?.includes('read_back'))).toBe(true) // it is told to read the bill again
  v.hear('yes')
  expect(await v.tool('save_now')).toMatchObject({ saved: false })
  expect(await bills()).toBe(before)
  v.goAway()
  await expect.poll(() => v.sockets).toBe(3)
  await expect(panel(page)).toHaveAttribute('data-phase', 'listening', { timeout: 10_000 })
})

test('it is told quietly about a new page, and can look at the rows in view after a search and a scroll', async ({ page }, info) => {
  const v = await prepare(page)
  await page.goto('/home')
  await talk(page)
  if (info.project.name === 'phone') await page.getByRole('button', { name: 'Make small, keep talking' }).click()
  await page.getByRole('link', { name: 'Stock' }).first().click()
  await expect(page).toHaveURL(/\/stock$/)
  const note = () => JSON.stringify(v.got.filter((m) => m.clientContent).at(-1) ?? '')
  await expect.poll(note, { timeout: 8000 }).toContain('/stock')
  expect(note()).toContain('"turnComplete":false')
  await page.getByPlaceholder(/search/i).first().fill(item.split(' ')[0]!)
  await expect(page.getByText(item).first()).toBeVisible()
  await expect.poll(async () => JSON.stringify(await v.tool('look_at_screen'))).toContain(item)
  const seen = await v.tool('look_at_screen')
  expect(JSON.stringify(seen)).not.toMatch(/\d{10}/)
  expect((seen.rows as string[]).length).toBeLessThanOrEqual(20)
})

test('noise that stops the voice: it goes on, the hold button is offered, and nothing on the screen moves', async ({ page }) => {
  const v = await prepare(page)
  await page.goto('/home')
  await talk(page)
  const at = async () => { const b = (await page.getByTestId('live-circle').boundingBox())!, o = (await page.getByTestId('live-circle').getByTestId('orb').boundingBox())!; return [b.x, b.y, o.width, o.height].map(Math.round) }
  const still = await at()
  for (const n of [1, 2]) {
    v.hear('how is the stock')
    await page.waitForTimeout(1600)
    v.say('The warehouse is in good order, and rice is low.', 6)
    await expect(panel(page)).toHaveAttribute('data-phase', 'speaking')
    await expect(page.getByTestId('live-stop')).toBeVisible()
    expect(await at()).toEqual(still)
    v.cut()
    await expect.poll(() => v.got.filter((m) => m.realtimeInput?.text?.includes('only noise')).length, { timeout: 6000 }).toBe(n)
  }
  await page.getByTestId('live-offer-hold').getByRole('button', { name: 'Use it' }).click()
  const hold = page.getByTestId('live-hold')
  await expect(page.getByTestId('live-state')).toHaveText('Hold the button and speak')
  const b = (await hold.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await expect(hold).toHaveText('Speak now')
  await page.mouse.up()
  await expect(hold).toHaveText('Hold to talk')
  v.say('A long answer that is not wanted.', 6)
  await page.getByTestId('live-stop').click()
  await expect(panel(page)).toHaveAttribute('data-phase', 'listening')
  await page.waitForTimeout(2600)
  expect(v.got.filter((m) => m.realtimeInput?.text?.includes('only noise'))).toHaveLength(2) // stopped by a person, not by noise
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

test('a wrong figure is never heard: the voice gets the right sentence, and after two times the screen answers', async ({ page }) => {
  const v = await prepare(page)
  let kept = ''
  await page.route('**/learning/unanswered', (r) => { kept = r.request().postData() ?? ''; return r.fulfill({ status: 204 }) })
  await page.goto('/home')
  await talk(page)
  const heard = async () => { let spoke = false; for (let i = 0; i < 12; i++) { spoke ||= (await panel(page).getAttribute('data-phase')) === 'speaking'; await page.waitForTimeout(80) } return spoke }
  v.hear(`how much ${item} do we have`)
  const r = await v.tool('report', { topic: 'item', name: item })
  v.say(String(r.say), 1)
  expect(await heard()).toBe(true) // the truth is spoken
  await expect(panel(page)).toHaveAttribute('data-phase', 'listening', { timeout: 8000 })
  v.hear('how much is it')
  v.say(`${item} has nine hundred bags.`, 1)
  expect(await heard()).toBe(false)
  const told = () => v.got.map((m) => m.realtimeInput?.text ?? '').filter((t) => t.includes('The app stopped you'))
  expect(told()).toHaveLength(1)
  expect(told()[0]).toContain(String(r.say)) // it is given the server's own sentence
  await expect(panel(page)).not.toContainText('nine hundred')
  v.say(`${item} has eight hundred bags.`, 1)
  expect(await heard()).toBe(false)
  await expect(page.getByTestId('live-state')).toHaveText('Please see the screen.')
  await expect.poll(() => kept).toContain('how much is it')
  expect(told()).toHaveLength(1)
})

test('when the daily time is used it says so in plain words and opens no microphone', async ({ page }) => {
  await prepare(page)
  await page.route('**/agent/live-token', (r) => r.fulfill({ status: 429, json: { detail: { code: 'live_limit', message: 'Your live voice time for today is used. You can still type, and it starts again tomorrow.' } } }))
  await page.goto('/home')
  await page.getByTestId('advisor-circle').click()
  await expect(page.getByText(/live voice time for today is used/)).toBeVisible()
  expect(await micOn(page)).toBe(0)
})

test('the circle is on every main page, covers nothing at the end of the page, and stays away from forms', async ({ page }) => {
  test.setTimeout(120_000) // ten pages, each scrolled to its end
  await prepare(page)
  for (const path of ['/home', '/stock', '/purchase', '/reports', '/contacts', '/catalog']) {
    await page.goto(path)
    await expect(page.getByTestId('advisor-circle'), path).toBeVisible()
    await page.waitForLoadState('networkidle')
    const under = await page.evaluate(async () => {
      // To the very end: long lists load more on the way, and side panels scroll by themselves.
      for (let i = 0, last = -1; i < 40 && last !== document.documentElement.scrollHeight; i++) {
        last = document.documentElement.scrollHeight
        window.scrollTo(0, last)
        for (const e of Array.from(document.querySelectorAll('main *'))) if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight
        await new Promise((r) => setTimeout(r, 400))
      }
      const c = document.querySelector('[data-testid=advisor-circle]')!.getBoundingClientRect()
      const hit = Array.from(document.querySelectorAll<HTMLElement>('main button, main a, main input, main td')).filter((e) => {
        const b = e.getBoundingClientRect()
        return b.width && b.height && b.width < innerWidth * 2 && b.left < c.right - 2 && b.right > c.left + 2 && b.top < c.bottom - 2 && b.bottom > c.top + 2 && getComputedStyle(e).visibility !== 'hidden'
      })
      return { hit: hit.map((e) => (e.textContent || e.getAttribute('aria-label') || e.tagName).slice(0, 40)), side: document.documentElement.scrollWidth - innerWidth }
    })
    expect(under, path).toEqual({ hit: [], side: expect.any(Number) })
    expect(under.side, path).toBeLessThanOrEqual(0)
  }
  for (const path of ['/purchase/new', '/settings', '/assistant', '/catalog/quick-add']) {
    await page.goto(path)
    await expect(page.locator('main')).toBeVisible()
    await expect(page.getByTestId('advisor-circle'), path).toHaveCount(0)
  }
})

test('one tip per page, silent until tapped, and a closed tip stays closed today', async ({ page }) => {
  await prepare(page)
  await page.route('**/agent/tip?**', (r) => r.fulfill({ json: r.request().url().includes('page=home') ? { key: 'low:1', text: '1 item is low. First: SUGAR.', label: 'Order now', to: '/purchase/new' } : null }))
  await page.goto('/home')
  await expect(page.getByTestId('advisor-tip')).toContainText('SUGAR')
  await expect(page.getByTestId('advisor-tip').getByRole('link', { name: 'Order now' })).toBeVisible()
  await page.getByRole('button', { name: 'Close tip' }).click()
  await expect(page.getByTestId('advisor-tip')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('advisor-circle')).toBeVisible()
  await page.waitForTimeout(1800)
  await expect(page.getByTestId('advisor-tip')).toHaveCount(0)
})

test('staff have the circle too, and the voice gets no money for them', async ({ page }) => {
  const v = await prepare(page, s.staff.refresh)
  await page.goto('/staff/home')
  await talk(page)
  v.hear('how much did we buy')
  expect(JSON.stringify(await v.tool('report', { topic: 'purchases' }))).not.toMatch(/₹|\d{4,}/)
  expect(await v.tool('purchase_form', { supplier, lines: [{ item, qty: 1 }] })).toHaveProperty('error')
  await expect(page.getByTestId('purchase-card')).toHaveCount(0)
})

test('the selling rate can be typed, taken from last time, or left out; one below the purchase rate needs a tap', async ({ page }) => {
  const v = await prepare(page)
  await page.goto('/home')
  await talk(page)
  v.hear('buy')
  await v.tool('purchase_form', { supplier, lines: [{ item, qty: 9, unit: 'bag', rate: 2000, rate_basis: 'per_bag' }] })
  const sell = page.getByTestId('card-selling-0')
  await sell.getByRole('button', { name: /Sell rate/ }).click()
  await page.getByTestId('card-sell-0').fill('1900')
  await page.getByTestId('card-sell-0').press('Enter')
  await expect(sell).toContainText('Lower than the purchase rate')
  await expect(page.getByTestId('card-needs-tap')).toBeVisible()
  const ok = await v.tool('purchase_form', { lines: [{ line: 1, selling_rate: 2150 }], no_extras: true })
  expect(String(ok.read_back)).toContain('selling rate ₹2,150 per bag')
  await expect(page.getByTestId('card-needs-tap')).toHaveCount(0)
  await page.getByTestId('card-save').click()
  await expect(page.getByTestId('live-saved')).toContainText('Saved')

  v.hear('buy again')
  const next = await v.tool('purchase_form', { start_new: true, supplier, lines: [{ item, qty: 4, unit: 'bag', rate: 2010, rate_basis: 'per_bag' }] })
  expect(JSON.stringify(next.lines)).toContain('selling rate ₹2,150')
  await page.getByRole('button', { name: /Same as last: ₹2,150/ }).click()
  await expect(sell).toContainText('₹2,150')
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(wide).toBeLessThanOrEqual(0)
})

test('a new supplier by voice is saved by a yes; a payment waits for the button', async ({ page }) => {
  const v = await prepare(page)
  const name = `Voice House ${Math.random().toString(36).slice(2, 6)}`
  await page.goto('/home')
  await talk(page)
  const form = page.getByTestId('change-card')
  v.hear(`new supplier ${name}`)
  const a = await v.tool('change_form', { action: 'create_supplier', name })
  expect(String(a.ask)).toContain('Which place?')
  v.hear('Kochi')
  const b = await v.tool('change_form', { action: 'create_supplier', place: 'Kochi' })
  expect(String(b.read_back)).toContain(`New supplier: ${name}, Place Kochi`)
  await expect(form.getByTestId('change-place')).toHaveValue('Kochi')
  v.say(String(b.read_back))
  await page.waitForTimeout(1300)
  v.hear('yes save')
  const r = await v.tool('save_now')
  expect(r.saved, JSON.stringify(r)).toBe(true)
  await expect(form).toHaveCount(0)
  const all = await call<{ name: string }[]>(`/v1/businesses/${s.businessId}/suppliers`, { token: s.owner.access })
  expect(all.filter((x) => x.name === name)).toHaveLength(1)

  const p = await v.tool('change_form', { action: 'cancel_purchase', reason: 'wrong' })
  expect(JSON.stringify(p)).toContain('Which bill')
  await v.tool('close_form')
  await expect(form).toHaveCount(0)
})

test('a name that could be two is asked once with big buttons; an item kept in kg says so and offers the same in kg', async ({ page }) => {
  const b = `/v1/businesses/${s.businessId}`
  const tag = Math.random().toString(36).slice(2, 6).toUpperCase()
  const one = await createSupplierAndItem(s, `PICKCO ${tag}`, `ZEBRA${tag} GOLD 50KG`)
  const made = await call<{ category_id: string }>(`${b}/catalog-items/${one.itemId}`, { token: s.owner.access })
  const add = async (name: string, price: number) => {
    const i = await call<{ id: string }>(`${b}/catalog-items`, { method: 'POST', token: s.owner.access, body: JSON.stringify({ category_id: made.category_id, name, default_unit: 'kg', default_supplier_ids: [one.supplierId] }) })
    await call(`${b}/catalog-items/${i.id}`, { method: 'PATCH', token: s.owner.access, body: JSON.stringify({ default_unit: 'kg', default_landing_cost: price }) })
  }
  await add(`ZEBRA${tag} SILVER 50 KG`, 1857.5)
  const v = await prepare(page)
  await page.goto('/home')
  await talk(page)
  v.hear('zebra')
  const asked = await v.tool('purchase_form', { supplier: `PICKCO ${tag}`, lines: [{ item: `zebra${tag}`, qty: 100, unit: 'bag' }] })
  expect(JSON.stringify(asked.choose_from)).toContain('SILVER')
  const pick = panel(page).getByRole('group', { name: 'Pick the item' }).getByRole('button')
  await expect(pick).toHaveCount(2)
  expect((await pick.first().boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await pick.filter({ hasText: 'SILVER' }).click()
  const help = page.getByTestId('card-kept-in-kg-0')
  await expect(help).toBeVisible()
  await expect(panel(page)).not.toContainText('92,875') // a bag price is never multiplied by the bag size
  await expect(panel(page)).not.toContainText('Same as last')
  await help.getByRole('button', { name: 'Write 5,000 kg' }).click()
  await expect(help).toHaveCount(0)
  await expect(panel(page)).toContainText('5,000 kg')
})

test('a new broker in the middle of a purchase: the purchase waits and comes back with the broker; commission without its kind is asked', async ({ page }) => {
  const b = `/v1/businesses/${s.businessId}`
  const name = `Midbroker ${Math.random().toString(36).slice(2, 7)}`
  const v = await prepare(page)
  await page.goto('/home')
  await talk(page)
  const form = page.getByTestId('purchase-card'), commission = page.getByTestId('card-commission')
  v.hear(`buy 7 bags of ${item} from ${supplier}, broker ${name}, commission 5, payment after 15 days`)
  const r = await v.tool('purchase_form', { supplier, broker: name, commission: 5, commission_per: 'percent', payment_days: 15, lines: [{ item, qty: 7, unit: 'bag', rate: 2000, rate_basis: 'per_bag', no_selling_rate: true }] })
  expect(String(r.make_new)).toContain(`There is no broker called ${name}`)
  await expect(commission.getByRole('button', { name: '₹5 a bag', exact: true })).toBeVisible() // nobody said percent
  v.hear('yes make it')
  const change = await v.tool('change_form', { action: 'create_broker', name })
  await expect(form).toHaveCount(0)
  await expect(page.getByTestId('live-waiting')).toContainText(supplier)
  await page.screenshot({ path: `test-results/waiting-${test.info().project.name}.png` })
  v.say(String(change.read_back))
  await page.waitForTimeout(1300)
  v.hear('yes save')
  const saved = await v.tool('save_now')
  expect(saved, JSON.stringify(saved)).toMatchObject({ saved: true })
  await expect(form).toBeVisible()
  await expect(page.getByTestId('card-broker')).toContainText(name)
  await expect(form).toContainText('7 bags')
  await commission.getByRole('button', { name: '₹5 a bag', exact: true }).click()
  await expect(page.getByTestId('card-total')).toContainText('₹14,035')
  await page.screenshot({ path: `test-results/terms-${test.info().project.name}.png` })
  expect(await form.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
  await page.getByTestId('card-save').click()
  await expect(page.getByTestId('live-saved')).toContainText('Saved')
  const broker = (await call<{ id: string; name: string }[]>(`${b}/brokers`, { token: s.owner.access })).find((x) => x.name === name)!

  v.hear(`the number of ${name} is 98470 12345`) // and a number for that broker
  const num = await v.tool('change_form', { action: 'edit_broker', broker: name, phone: '9847012345' })
  expect(String(num.read_back)).toContain('9 8 4 7 0 1 2 3 4 5')
  v.say(String(num.read_back))
  await page.waitForTimeout(1300)
  v.hear('yes save')
  expect(await v.tool('save_now')).toMatchObject({ saved: true })
  const now = (await call<{ id: string; phone: string }[]>(`${b}/brokers`, { token: s.owner.access })).find((x) => x.id === broker.id)!
  expect(now.phone).toBe('9847012345')

  v.hear('buy again') // last time's terms are offered, not filled in
  const again = await v.tool('purchase_form', { start_new: true, supplier, lines: [{ item, qty: 2, unit: 'bag', rate: 2000, rate_basis: 'per_bag', no_selling_rate: true }] })
  expect(String(again.ask_once)).toContain(name)
  await expect(page.getByTestId('card-total')).toContainText('₹4,000')
  await page.getByTestId('card-offer').click()
  await expect(page.getByTestId('card-total')).toContainText('₹4,010')
  await expect(page.getByTestId('card-broker')).toContainText(name)
})

test('on New purchase the voice fills the page itself: an unfinished item is marked, a hand change is kept, one yes saves once', async ({ page }) => {
  const v = await prepare(page)
  const size = test.info().project.name
  const before = await bills()
  await page.goto('/purchase/new')
  const wizard = page.getByTestId('purchase-wizard')
  await expect(wizard).toBeVisible()
  await page.getByTestId('wizard-talk').click()
  await expect(panel(page)).toHaveAttribute('data-phase', 'listening', { timeout: 10_000 })
  v.hear(`from ${supplier}, 9 bags of ${item}`)
  const first = await v.tool('purchase_form', { supplier, lines: [{ item, qty: 9, unit: 'bag' }] })
  expect(String(first.ask)).toContain('purchase rate')
  await expect(page.getByTestId('purchase-card')).toHaveCount(0) // no second form
  const waiting = page.getByTestId('talk-lines')
  await expect(waiting).toContainText('9 bags')
  await expect(waiting.locator('.field-asked')).toHaveCount(1)
  v.say('What is the purchase rate, and the selling rate?')
  await page.screenshot({ path: `test-results/page-asks-${size}.png` })
  v.hear('2050 a bag, no selling rate, payment after 12 days')
  const full = await v.tool('purchase_form', { payment_days: 12, no_extras: true, lines: [{ line: 1, rate: 2050, rate_basis: 'per_bag', no_selling_rate: true }] })
  expect(String(full.read_back)).toContain('18,450')
  await expect(waiting).toHaveCount(0)
  if (size === 'phone') await expect(wizard).toContainText('Total') // the page went on to its last step by itself
  await expect(wizard).toContainText(item)
  await expect(page.getByText('18,450').first()).toBeVisible()
  v.say(String(full.read_back))
  await readOut(page)
  await page.screenshot({ path: `test-results/page-full-${size}.png` })
  const strip = (await panel(page).boundingBox())!, button = (await wizard.getByRole('button', { name: /^Save$/ }).boundingBox())!
  expect(button.y + button.height <= strip.y + 1 || button.x + button.width <= strip.x + 1, 'Save is not under the talk').toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

  await wizard.getByRole('button', { name: new RegExp(`^Remove ${item}`) }).or(wizard.getByText(item).first()).first().waitFor()
  v.hear('make it 11 bags')
  const more = await v.tool('purchase_form', { lines: [{ line: 1, qty: 11 }] })
  expect(String(more.read_back)).toContain('22,550')
  await expect(page.getByText('22,550').first()).toBeVisible()
  v.say(String(more.read_back))
  await page.waitForTimeout(1300)
  v.hear('yes save')
  expect(await v.tool('save_now')).toMatchObject({ saved: true })
  expect(await bills()).toBe(before + 1)
  await expect(page.getByTestId('live-saved')).toContainText('Saved')
  await expect(wizard).not.toContainText(item) // the page is ready for the next one
  await page.getByTestId('live-close').click()
  await page.goto('/home')
  await expect(page).toHaveURL(/home/)
})

test('a page half filled by hand is known to the voice, and its own Save leaves nothing behind to save twice', async ({ page }) => {
  const v = await prepare(page)
  const before = await bills()
  await page.goto('/home')
  await talk(page)
  v.hear('buy')
  await v.tool('purchase_form', { supplier, lines: [{ item, qty: 3, unit: 'bag', rate: 2111, rate_basis: 'per_bag', no_selling_rate: true }], no_extras: true })
  await page.getByTestId('card-full-page').click() // goes on, on the page
  const wizard = page.getByTestId('purchase-wizard')
  await expect(wizard).toBeVisible()
  await expect(panel(page)).toBeVisible()
  await expect(page.getByTestId('purchase-card')).toHaveCount(0)
  if (test.info().project.name === 'phone') { await expect(page.getByLabel('Payment days')).toBeVisible() }
  await page.getByLabel('Payment days').first().fill('21') // by hand
  await expect.poll(() => v.got.some((m) => m.realtimeInput?.text?.includes('payment in 21 days'))).toBe(true)
  const r = await v.tool('purchase_form', { lines: [{ line: 1, qty: 4 }] })
  expect(JSON.stringify(r)).toContain('21 days')
  if (test.info().project.name === 'phone') await expect(wizard).toContainText('8,444')
  else { await expect(page.getByLabel('Payment days').first()).toHaveValue('21'); await expect(wizard).toContainText('8,444') }
  // A slow line: what is said while the page is saving changes nothing and makes no second bill.
  await page.route(/\/trade-purchases$/, async (r) => { if (r.request().method() === 'POST') await new Promise((ok) => setTimeout(ok, 2500)); await r.continue() })
  const sent = page.waitForRequest((r) => r.method() === 'POST' && /\/trade-purchases$/.test(r.url()))
  await wizard.getByRole('button', { name: /^Save$/ }).click()
  const sure = page.getByRole('dialog').filter({ hasText: 'Confirm purchase save?' }).getByRole('button', { name: 'Save' })
  if (test.info().project.name !== 'phone') await sure.click()
  await sent
  v.hear('make it 50 bags')
  expect(JSON.stringify(await v.tool('purchase_form', { lines: [{ line: 1, qty: 50 }] }))).toContain('being saved now')
  expect(await v.tool('save_now')).toMatchObject({ saved: false })
  await expect.poll(bills).toBe(before + 1)
  v.hear('yes save')
  expect(await v.tool('save_now')).toMatchObject({ saved: false })
  expect(await bills()).toBe(before + 1)
})
