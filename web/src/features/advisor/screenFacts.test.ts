import { beforeEach, describe, expect, it } from 'vitest'
import { clean, rememberScreen, screenBefore, screenNow } from './screenFacts'

const page = (html: string) => { document.body.innerHTML = `<main>${html}</main>` }
beforeEach(() => {
  // jsdom draws nothing: a test says where a part is with data-y
  Element.prototype.getBoundingClientRect = function (this: Element) { const y = Number(this.closest('[data-y]')?.getAttribute('data-y') ?? 10); return { top: y, bottom: y + 20, left: 0, right: 100, width: 100, height: 20, x: 0, y, toJSON: () => ({}) } }
})
const facts = (path = '/stock') => screenNow(path, true).facts!.join('\n')

describe('what the assistant is told about the screen', () => {
  it('names the page, the chosen filter, the search and only the rows in view', () => {
    page(`<h1>Stock</h1><button aria-pressed="true">Low</button><button aria-pressed="false">All</button><input type="search" aria-label="Search stock" value="rice">
      <ul><li><span>JAYA RICE</span><b class="text-error">4 bags</b></li><li data-y="5000"><span>FAR AWAY</span></li></ul>`)
    expect(screenNow('/stock').facts).toBeUndefined()
    expect(screenNow('/stock').page).toBe('Stock')
    const f = facts()
    expect(f).toContain('Chosen: Low')
    expect(f).toContain('Search stock: rice')
    expect(f).toContain('JAYA RICE · 4 bags (in red)')
    expect(f).not.toContain('FAR AWAY')
  })
  it('never carries passwords, phones, mail, tax numbers, hidden parts or private pages', () => {
    page(`<h1>Supplier</h1><input type="password" aria-label="Password" value="s3cret"><input type="hidden" value="hid"><input type="text" aria-label="Phone" value="98470 12345">
      <input type="text" aria-label="GSTIN" value="32ABCDE"><p>Call +91 98470 12345 or a@b.com</p><p hidden>secret note</p><p data-private>cost price</p><p>GST 32BADPT7010H1ZZ</p><p>Bill 2026-12-24</p>`)
    const f = facts('/supplier/x')
    for (const no of ['s3cret', 'hid', '98470', '32ABCDE', 'a@b.com', 'BADPT', 'secret note', 'cost price']) expect(f).not.toContain(no)
    expect(f).toContain('Bill 2026-12-24')
    expect(screenNow('/settings/users/1', true).facts).toBeUndefined()
  })
  it('an open dialog is what "this" means, not the page behind it or the talk itself', () => {
    page('<h1>Stock</h1><p>behind</p>')
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-label="Count rice"><p>How many bags?</p></div><section role="dialog" data-testid="live-panel" aria-label="Live talk"><p>words said</p></section>')
    const s = screenNow('/stock', true)
    expect(s.page).toBe('Count rice')
    expect(s.facts).toEqual(['How many bags?'])
  })
  it('fits the limits of the server and keeps the page before the assistant', () => {
    page(`<h1>Many</h1><ul>${Array.from({ length: 60 }, (_, i) => `<li>Row ${i} ${'x'.repeat(300)}</li>`).join('')}</ul>`)
    rememberScreen('/stock')
    page('<h1>Assistant</h1>')
    rememberScreen('/assistant')
    const s = screenBefore()!
    expect(s.route).toBe('/stock')
    expect(s.facts).toHaveLength(20)
    expect(Math.max(...s.facts!.map((f) => f.length))).toBeLessThanOrEqual(200)
  })
  it('keeps dates and amounts', () => expect(clean('₹14,66,000 on 2026-12-24')).toBe('₹14,66,000 on 2026-12-24'))
})
