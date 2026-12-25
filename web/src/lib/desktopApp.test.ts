import { afterEach, expect, it, vi } from 'vitest'
import { inDesktopApp, tellDesktop } from './desktopApp'
import { pushSupported } from './push'

const w = window as unknown as { chrome?: unknown }
afterEach(() => { delete w.chrome })

it('a browser is not the Windows app, and nothing breaks there', () => {
  expect(inDesktopApp()).toBe(false)
  tellDesktop('a', 'b', '/home')
})
it('the Windows app gets three lines, whatever is in a name, and no phone alerts switch', () => {
  const postMessage = vi.fn()
  w.chrome = { webview: { postMessage } }
  tellDesktop('Harisree', 'SUGAR\n50KG is out\r\nof stock', '/notifications')
  expect(postMessage).toHaveBeenCalledWith('Harisree\nSUGAR 50KG is out of stock\n/notifications')
  expect(pushSupported()).toBe(false)
})
