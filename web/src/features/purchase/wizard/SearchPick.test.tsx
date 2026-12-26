import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { placeList, SearchPick, type PickItem } from './SearchPick'

const items: PickItem[] = ['916 RAVA 30 KG', '916 RAVA 50 KG', 'SUGAR 50 KG', 'MAIDA 50 KG', 'ATTA 25 KG', 'BESAN 30 KG']
  .map((label, i) => ({ id: String(i + 1), label }))

afterEach(() => { cleanup(); vi.restoreAllMocks() })

test('the list opens under the field and is capped to the screen above the keyboard', () => {
  // iPhone with the keyboard open: about 420px of the page are visible.
  const p = placeList({ top: 90, bottom: 158, left: 16, width: 361 }, { top: 0, height: 420 })
  expect(p.up).toBe(false)
  expect(p.top).toBe(162)
  expect(p.maxHeight).toBe(250) // 420 - 158 - 4 gap - 8 edge
  expect(p.left).toBe(16)
  expect(p.width).toBe(361)
})

test('a field near the bottom of the screen opens its list above it', () => {
  const p = placeList({ top: 600, bottom: 660, left: 0, width: 300 }, { top: 0, height: 700 })
  expect(p.up).toBe(true)
  expect(p.bottom).toBe(596)
  expect(p.maxHeight).toBe(320)
})

test('the list never gets so small that nothing fits', () => {
  expect(placeList({ top: 10, bottom: 70, left: 0, width: 300 }, { top: 0, height: 120 }).maxHeight).toBe(96)
})

test('the field is a search box, so iPhone does not offer to autofill a contact into it', () => {
  render(<SearchPick label="Item" placeholder="Type item name or code" items={items} value="" onPick={() => {}} />)
  const box = screen.getByRole('combobox')
  expect(box).toHaveAttribute('type', 'search')
  expect(box.getAttribute('name')).toMatch(/^search/)
  expect(box.id).toMatch(/^search/)
  expect(box).toHaveAttribute('autocomplete', 'off')
  expect(box).toHaveAttribute('autocorrect', 'off')
  expect(screen.getByLabelText('Item')).toBe(box)
})

test('every suggestion is in a fixed list placed under the field, so a sheet body cannot cut it off', () => {
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: { offsetTop: 0, height: 420, addEventListener() {}, removeEventListener() {} } })
  const realRect = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute('role') === 'combobox') return { top: 90, bottom: 158, left: 16, right: 377, width: 361, height: 68, x: 16, y: 90, toJSON() {} } as DOMRect
    if (this.getAttribute('role') === 'listbox') { const t = parseFloat(this.style.top) || 0, l = parseFloat(this.style.left) || 0; return { top: t, left: l, bottom: t + 200, right: l + 361, width: 361, height: 200, x: l, y: t, toJSON() {} } as DOMRect }
    return realRect.call(this)
  })
  render(<SearchPick label="Item" placeholder="Type item name or code" items={items} value="" onPick={() => {}} />)
  fireEvent.focus(screen.getByRole('combobox'))
  const list = screen.getByRole('listbox')
  expect(list).toHaveClass('fixed')
  expect(list).toHaveClass('overflow-y-auto')
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(items.map((i) => i.label))
  expect(list.style.top).toBe('162px')
  expect(list.style.left).toBe('16px')
  expect(list.style.width).toBe('361px')
  expect(list.style.maxHeight).toBe('250px')
  expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'true')
  Reflect.deleteProperty(window, 'visualViewport')
})

test('the list corrects its place when a glass sheet shifts what "fixed" means', () => {
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: { offsetTop: 0, height: 800, addEventListener() {}, removeEventListener() {} } })
  const realRect = HTMLElement.prototype.getBoundingClientRect
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute('role') === 'combobox') return { top: 200, bottom: 260, left: 100, right: 400, width: 300, height: 60, x: 100, y: 200, toJSON() {} } as DOMRect
    // The containing block sits 40px down and 20px right of the screen's top-left corner.
    if (this.getAttribute('role') === 'listbox') { const t = (parseFloat(this.style.top) || 0) + 40, l = (parseFloat(this.style.left) || 0) + 20; return { top: t, left: l, bottom: t + 100, right: l + 300, width: 300, height: 100, x: l, y: t, toJSON() {} } as DOMRect }
    return realRect.call(this)
  })
  render(<SearchPick label="Supplier" placeholder="Search supplier" items={items} value="" onPick={() => {}} />)
  fireEvent.focus(screen.getByRole('combobox'))
  const list = screen.getByRole('listbox')
  expect(list.style.top).toBe('224px') // 264 wanted on screen, minus the 40px shift
  expect(list.style.left).toBe('80px')
  Reflect.deleteProperty(window, 'visualViewport')
})

test('typing filters, a tap picks, and Esc closes only the list', () => {
  const onPick = vi.fn()
  render(<SearchPick label="Item" placeholder="Type item name or code" items={items} value="" onPick={onPick} />)
  const box = screen.getByRole('combobox')
  fireEvent.focus(box)
  fireEvent.change(box, { target: { value: 'rava' } })
  const labels = screen.getAllByRole('option').map((o) => o.textContent)
  expect(labels.slice(0, 2)).toEqual(['916 RAVA 30 KG', '916 RAVA 50 KG'])
  fireEvent.click(screen.getByText('916 RAVA 50 KG'))
  expect(onPick).toHaveBeenCalledWith(items[1])
  expect(screen.queryByRole('listbox')).toBeNull()
  fireEvent.focus(box)
  expect(screen.getByRole('listbox')).toBeInTheDocument()
  expect(fireEvent.keyDown(box, { key: 'Escape' })).toBe(false) // false = default prevented, so the sheet stays open
  expect(screen.queryByRole('listbox')).toBeNull()
})
