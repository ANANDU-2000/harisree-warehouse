import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Sheet } from './Sheet'

vi.mock('@/features/guide/GuideButton', () => ({ GuideButton: () => null }))

type VV = { offsetTop: number; height: number; addEventListener: (t: string, f: () => void) => void; removeEventListener: () => void; fire: () => void }
let vv: VV

beforeEach(() => {
  // A phone: no tablet or desktop media query matches.
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.removeAttribute('open') }
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 })
  const subs: (() => void)[] = []
  vv = { offsetTop: 0, height: 844, addEventListener: (_t, f) => { subs.push(f) }, removeEventListener() {}, fire: () => subs.forEach((f) => f()) }
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv })
})
afterEach(() => { cleanup(); Reflect.deleteProperty(window, 'visualViewport') })

const page = () => render(<Sheet open onClose={() => {}} title="Add item" size="full" footer={<button type="button">Save item</button>}><input aria-label="Item" /></Sheet>)

test('without the keyboard the footer keeps room for the home indicator', () => {
  page()
  const foot = screen.getByTestId('sheet-footer')
  expect(foot.className).toContain('safe-area-inset-bottom')
  expect(foot.firstElementChild!.className).toContain('p-4')
})

test('with the keyboard up the footer sits tight above it: no home-indicator gap, less padding', () => {
  page()
  act(() => { vv.height = 470; vv.fire() })
  const foot = screen.getByTestId('sheet-footer')
  expect(foot.className).not.toContain('safe-area-inset-bottom')
  expect(foot.firstElementChild!.className).toContain('py-2')
  expect(screen.getByRole('dialog', { hidden: true })).toHaveAttribute('data-keyboard', 'open')
  // The page is cut to the area above the keyboard.
  expect((screen.getByRole('dialog', { hidden: true }).firstElementChild as HTMLElement).style.height).toBe('470px')
  act(() => { vv.height = 844; vv.fire() })
  expect(screen.getByTestId('sheet-footer').className).toContain('safe-area-inset-bottom')
})
