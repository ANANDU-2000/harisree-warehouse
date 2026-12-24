/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { seed, type Seeded } from './seed'

let s: Seeded
test.beforeAll(async () => { s = await seed() })

const ndjson = (events: unknown[]) => events.map((e) => JSON.stringify(e)).join('\n') + '\n'
/** A real, playable WAV tone. */
function wav(seconds: number): string {
  const rate = 8000, n = Math.round(rate * seconds), b = Buffer.alloc(44 + n * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 4) * 3000), 44 + i * 2)
  return b.toString('base64')
}
type Probe = { mics: number; micOn: number; maxMics: number; playing: number; maxPlaying: number; overlap: boolean; beepsTo: number }

/** The microphone is a generated tone ("speech") for the first `beepsTo` openings, then silence. Counts every mic and every sound in use. */
async function open(page: Page, talks = 1) {
  await page.addInitScript(({ t, talks }) => {
    localStorage.setItem('hx.refresh', t)
    const p: Probe = { mics: 0, micOn: 0, maxMics: 0, playing: 0, maxPlaying: 0, overlap: false, beepsTo: talks }
    ;(window as unknown as { probe: Probe }).probe = p
    const check = () => { p.maxMics = Math.max(p.maxMics, p.micOn); p.maxPlaying = Math.max(p.maxPlaying, p.playing); if (p.micOn && p.playing) p.overlap = true }
    navigator.mediaDevices.getUserMedia = async () => {
      p.mics++
      const ctx = new AudioContext(), dest = ctx.createMediaStreamDestination()
      await new Promise((r) => setTimeout(r, 100))
      if (p.mics <= p.beepsTo) {
        const o = ctx.createOscillator(), g = ctx.createGain()
        g.gain.value = 0.4; o.connect(g).connect(dest); o.start(ctx.currentTime + 0.3); o.stop(ctx.currentTime + 1.3)
      }
      p.micOn++; check()
      const track = dest.stream.getTracks()[0]!, end = track.stop.bind(track)
      let on = true
      track.stop = () => { if (on) { on = false; p.micOn-- } end() }
      return dest.stream
    }
    const RealAudio = window.Audio
    window.Audio = function (src?: string) {
      const a = new RealAudio(src)
      let on = false
      a.addEventListener('playing', () => { if (a.duration > 0.1 && !on) { on = true; p.playing++; check() } })
      for (const ev of ['pause', 'ended', 'emptied']) a.addEventListener(ev, () => { if (on) { on = false; p.playing-- } })
      return a
    } as unknown as typeof Audio
  }, { t: s.owner.refresh, talks })
  await page.goto('/assistant')
}
const probe = (page: Page) => page.evaluate(() => (window as unknown as { probe: Probe }).probe)
const live = (page: Page) => page.getByTestId('live-voice')

test('live conversation: sends when I stop talking, shows and speaks the reply, then listens again without overlapping', async ({ page }) => {
  let turns = 0
  await page.route('**/agent/voice**', (r) => {
    turns++
    return r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson([{ type: 'transcript', text: 'how much rice' }, { type: 'text', text: 'You have 12 bags of rice.' }, { type: 'audio', mime: 'audio/wav', b64: wav(1.5) }, { type: 'done' }]) })
  })
  await open(page)
  await page.getByTestId('assistant-live').click()
  await expect(live(page)).toHaveAttribute('data-phase', 'listening')
  await expect(live(page)).toHaveAttribute('data-phase', 'speaking', { timeout: 10_000 }) // no tap in between
  await expect(page.getByText('how much rice').last()).toBeVisible()
  await expect(page.getByText('You have 12 bags of rice.').last()).toBeVisible()
  await expect(live(page)).toHaveAttribute('data-phase', 'listening', { timeout: 6000 }) // its turn is over: listening again
  await expect(live(page)).toHaveAttribute('data-phase', 'paused', { timeout: 12_000 }) // nobody spoke: mic off, nothing sent
  expect(turns).toBe(1)
  expect(await probe(page)).toMatchObject({ mics: 2, micOn: 0, maxMics: 1, maxPlaying: 1, overlap: false })
  await page.getByTestId('live-end').click()
  await expect(live(page)).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await expect(page.getByTestId('assistant-thread').getByText('You have 12 bags of rice.')).toBeVisible()
})

test('live conversation: tapping the mic interrupts the reply, and End switches everything off', async ({ page }) => {
  await page.route('**/agent/voice**', (r) => r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson([{ type: 'transcript', text: 'tell me all' }, { type: 'text', text: 'A long answer.' }, { type: 'audio', mime: 'audio/wav', b64: wav(20) }, { type: 'done' }]) }))
  await open(page)
  await page.getByTestId('assistant-live').click()
  await expect(live(page)).toHaveAttribute('data-phase', 'speaking', { timeout: 10_000 })
  await page.getByTestId('live-main').click()
  await expect(live(page)).toHaveAttribute('data-phase', 'listening')
  expect(await probe(page)).toMatchObject({ playing: 0, micOn: 1, overlap: false })
  await page.getByTestId('live-end').click()
  await expect(live(page)).toHaveCount(0)
  await expect.poll(async () => (await probe(page)).micOn).toBe(0)
})

test('live conversation: a change to confirm ends live and waits for a tap; nothing is saved by voice', async ({ page }) => {
  let saved = false
  await page.route('**/agent/confirm', (r) => { saved = true; return r.abort() })
  await page.route('**/agent/voice**', (r) => r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson([{ type: 'transcript', text: 'count sugar 5' }, { type: 'confirm', tool: 'record_physical_count', summary: 'Record 5 bags of sugar', confirm_token: 'x' }, { type: 'done' }]) }))
  await open(page)
  await page.getByTestId('assistant-live').click()
  await expect(page.getByTestId('assistant-confirm')).toBeVisible({ timeout: 10_000 })
  await expect(live(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Confirm' })).toBeEnabled()
  expect((await probe(page)).mics).toBe(1)
  expect(saved).toBe(false)
})

test('two quick taps on the circle open one mic, and nothing plays over the typed answer that follows', async ({ page }) => {
  await page.route('**/agent/voice**', (r) => r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson([{ type: 'transcript', text: 'first' }, { type: 'text', text: 'First answer.' }, { type: 'audio', mime: 'audio/wav', b64: wav(6) }, { type: 'done' }]) }))
  await page.route('**/agent/chat', (r) => r.fulfill({ status: 200, contentType: 'application/x-ndjson', body: ndjson([{ type: 'text', text: 'Typed answer.' }, { type: 'done' }]) }))
  await open(page)
  await page.getByTestId('assistant-live').evaluate((b: HTMLElement) => { b.click(); b.click() })
  await expect(live(page)).toHaveAttribute('data-phase', 'speaking', { timeout: 10_000 })
  expect((await probe(page)).mics).toBe(1)
  await page.getByTestId('live-end').click()
  await page.getByRole('textbox', { name: 'Message' }).fill('second')
  await page.getByTestId('assistant-send').click()
  await expect(page.getByText('Typed answer.')).toBeVisible()
  expect(await probe(page)).toMatchObject({ playing: 0, maxPlaying: 1, maxMics: 1, overlap: false })
})

test('a failed voice turn says so with Retry, and the circle works again', async ({ page }) => {
  await page.route('**/agent/voice**', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"detail":"boom"}' }))
  await open(page)
  await page.getByTestId('assistant-live').click()
  await expect(page.getByTestId('voice-status')).toHaveAttribute('data-state', 'error', { timeout: 10_000 })
  await expect(page.getByTestId('voice-retry')).toBeVisible()
  await expect(page.getByTestId('assistant-live')).toBeEnabled()
})
