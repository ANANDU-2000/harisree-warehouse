import { afterEach, expect, it, vi } from 'vitest'
import { deviceOf, readApps } from './GetAppPage'

afterEach(() => vi.unstubAllGlobals())
const answer = (body: string, type: string) => vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(body, { headers: { 'content-type': type } }))))

it('knows the phone, also an iPad that says it is a Mac', () => {
  expect(deviceOf('Mozilla/5.0 (Linux; Android 14; SM-A15)', 5)).toBe('android')
  expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)', 5)).toBe('iphone')
  expect(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 5)).toBe('iphone')
  expect(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10)).toBe('computer')
})
it('the start page is not taken for the list of files', async () => {
  answer('<!doctype html>', 'text/html')
  expect(await readApps()).toBeNull()
  answer('{"version":"1.0.4","android":"Harisree.apk","windows":"Harisree-Setup.exe"}', 'application/json')
  expect((await readApps())?.android).toBe('Harisree.apk')
})
