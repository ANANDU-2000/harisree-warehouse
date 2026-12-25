/// <reference lib="dom" />
/** "Hey Sri": off at first, the words open the live talk without a touch, "Harisree" and other names do not, and it lets go of the microphone when switched off.
 *  The microphone plays recorded clips. This checks the app; how often the words are heard or mistaken is measured apart (1.4 % of near words wake it, "hey sthree" most). */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })
const clip = (n: string) => readFileSync(new URL(`./sounds/${n}.wav`, import.meta.url)).toString('base64')

async function prepare(page: Page, on: boolean) {
  await page.addInitScript(([t, wake]) => {
    if (!localStorage.getItem('hx.refresh')) localStorage.setItem('hx.refresh', t!)
    if (wake && !localStorage.getItem('hx.wake')) localStorage.setItem('hx.wake', '1')
    const w = window as unknown as { micOn: number; speak: (b64: string) => Promise<void> }
    w.micOn = 0
    const live = new Set<{ ctx: AudioContext; dest: MediaStreamAudioDestinationNode }>()
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext(), dest = ctx.createMediaStreamDestination(), track = dest.stream.getTracks()[0]!, end = track.stop.bind(track), me = { ctx, dest }
      live.add(me)
      w.micOn++
      let up = true
      track.stop = () => { if (up) { up = false; w.micOn--; live.delete(me) } end() }
      return dest.stream
    }
    w.speak = async (b64) => {
      for (const { ctx, dest } of live) {
        const src = ctx.createBufferSource()
        src.buffer = await ctx.decodeAudioData(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer)
        src.connect(dest)
        await new Promise<void>((r) => { src.onended = () => r(); src.start() })
      }
    }
  }, [s.owner.refresh, on ? '1' : ''] as const)
  await page.route('**/agent/live-token', (r) => r.fulfill({ json: { on: true, token: 'one-time', url: 'wss://voice.test/live', model: 'models/x', session_id: '00000000-0000-4000-8000-000000000001', seconds_left: 1800 } }))
  await page.route('**/agent/live-beat', (r) => r.fulfill({ json: { seconds_left: 1800 } }))
  await page.routeWebSocket(/voice\.test/, (ws) => ws.onMessage((raw) => { if ((JSON.parse(String(raw)) as { setup?: unknown }).setup) ws.send(JSON.stringify({ setupComplete: {} })) }))
}
const speak = (page: Page, name: string) => page.evaluate((b) => (window as unknown as { speak: (x: string) => Promise<void> }).speak(b), clip(name))
const micOn = (page: Page) => page.evaluate(() => (window as unknown as { micOn: number }).micOn)

test('off at first and nothing is loaded; the switch turns it on and off', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (r) => { if (/\.(wasm|onnx)/.test(r.url())) asked.push(r.url()) })
  await prepare(page, false)
  await page.goto('/settings?part=AI and guide')
  const box = page.getByTestId('wake-switch')
  await expect(box).not.toBeChecked()
  expect(await micOn(page)).toBe(0)
  expect(asked).toEqual([])
  await box.click()
  await expect(page.getByTestId('wake-state')).toContainText('Listening now', { timeout: 30_000 })
  await expect(page.getByTestId('wake-dot')).toBeVisible()
  expect(await micOn(page)).toBe(1)
  await box.click()
  await expect(page.getByTestId('wake-dot')).toHaveCount(0)
  await expect.poll(() => micOn(page), { timeout: 10_000 }).toBe(0)
})

test('the words open the talk without a touch, near words do not, and afterwards it listens again', async ({ page }) => {
  await prepare(page, true)
  await page.goto('/home')
  await page.mouse.click(2, 2) // a browser wants one touch after the app is opened
  await expect(page.getByTestId('wake-dot')).toBeVisible({ timeout: 30_000 })
  await speak(page, 'near')
  await page.waitForTimeout(1200)
  await expect(page.getByTestId('live-panel')).toHaveCount(0)
  await speak(page, 'hey-sri')
  await expect(page.getByTestId('live-panel')).toHaveAttribute('data-phase', 'listening', { timeout: 10_000 })
  expect(await micOn(page)).toBe(1) // one microphone, handed over
  await page.getByTestId('live-panel').getByRole('button', { name: 'End live talk' }).click()
  await expect(page.getByTestId('wake-dot')).toBeVisible({ timeout: 15_000 })
  expect(await micOn(page)).toBe(1)
})
