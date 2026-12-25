import { readFileSync, writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { TOPICS } from './steps'

/** The server answers "how do I…" from the same steps, so its copy must be the same text. Changed a step? Run with WRITE_GUIDE=1 once. */
it('the server has the same guide', () => {
  const file = '../backend/app/services/guide_steps.json'
  const now = `${JSON.stringify(TOPICS.map((t) => ({ key: t.key, title: t.title, match: t.match?.source.replaceAll('\\/', '/') ?? null, steps: t.steps.map((s) => ({ en: s.en, ml: s.ml })) })), null, 1)}\n`
  if (process.env.WRITE_GUIDE) writeFileSync(file, now)
  expect(readFileSync(file, 'utf8').replaceAll('\r\n', '\n')).toBe(now)
})
