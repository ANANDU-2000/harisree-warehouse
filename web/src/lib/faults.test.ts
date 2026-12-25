import { beforeEach, expect, test, vi } from 'vitest'
import { api, ApiError } from '@/api/client'
import { forgetTold, tellFault, watchFaults } from './faults'

vi.mock('@/api/client', async (real) => ({ ...(await real<typeof import('@/api/client')>()), api: vi.fn(() => Promise.resolve()) }))
let shop: string | undefined = 'b1'
beforeEach(() => { vi.mocked(api).mockClear(); forgetTold(); shop = 'b1'; watchFaults(() => shop) })

test('a fault is told once, with the page and without the address part after ?', () => {
  window.history.replaceState(null, '', '/stock?q=sugar')
  const e = new TypeError('x is not a function')
  tellFault(e); tellFault(e)
  expect(api).toHaveBeenCalledTimes(1)
  expect(vi.mocked(api).mock.calls[0]![0]).toBe('/v1/businesses/b1/app-health')
  expect(vi.mocked(api).mock.calls[0]![1]!.body).toMatchObject({ message: 'TypeError: x is not a function', page: '/stock' })
})
test('answers of the server, cancelled requests, browser notices and signed-out people are not faults', () => {
  tellFault(new ApiError(422, 'Which supplier?')); tellFault(new DOMException('stop', 'AbortError')); tellFault('ResizeObserver loop completed'); tellFault(undefined)
  shop = undefined; tellFault(new Error('a'))
  expect(api).not.toHaveBeenCalled()
})
test('a page failing in a loop stops at 20', () => {
  for (let i = 0; i < 50; i++) tellFault(new Error(`fault ${i}`))
  expect(api).toHaveBeenCalledTimes(20)
})
