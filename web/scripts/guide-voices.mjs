/** Makes the voice files of the guide, once: public/guide/<lang>/*.mp3. Only missing files are made, files of old texts are removed.
 * Run from web/: node scripts/guide-voices.mjs   (needs Node 22.18+, ffmpeg and GOOGLE_AI_API_KEY or GEMINI_API_KEY in backend/.env) */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { TOPICS, voiceFile } from '../src/features/guide/steps.ts'

const env = Object.fromEntries(readFileSync('../backend/.env', 'utf8').split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^["']|["']$/g, '')]))
const key = env.GOOGLE_AI_API_KEY || env.GEMINI_API_KEY
if (!key) throw new Error('No Google key in backend/.env')
const models = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts']

const want = TOPICS.flatMap((t) => t.steps.flatMap((s) => ['en', 'ml'].map((l) => ({ text: s[l], path: 'public' + voiceFile(t, s, l) }))))
for (const l of ['en', 'ml']) {
  mkdirSync(`public/guide/${l}`, { recursive: true })
  for (const f of readdirSync(`public/guide/${l}`)) if (!want.some((w) => w.path.endsWith(`/${l}/${f}`))) rmSync(`public/guide/${l}/${f}`)
}
const todo = want.filter((w) => !existsSync(w.path))
console.log(`${want.length} voices, ${todo.length} to make`)
let made = 0, stopped = ''
async function one(w) {
  for (const m of [...models]) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ contents: [{ parts: [{ text: w.text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } } }),
    }).catch(() => null)
    if (!r?.ok) { stopped = `${m}: ${r?.status ?? 'no answer'}`; if (r?.status === 429 || r?.status === 404 || r?.status === 400) models.splice(models.indexOf(m), 1); continue }
    const d = (await r.json()).candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData
    if (!d) continue
    const rate = /rate=(\d+)/.exec(d.mimeType ?? '')?.[1] ?? '24000'
    const f = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 's16le', '-ar', rate, '-ac', '1', '-i', 'pipe:0', '-b:a', '40k', w.path], { input: Buffer.from(d.data, 'base64') })
    if (f.status !== 0) throw new Error(String(f.stderr))
    made++
    return
  }
}
await Promise.all([0, 1, 2, 3].map(async () => { for (let w; models.length && (w = todo.shift());) await one(w) }))
console.log(`made ${made}${stopped ? `, last problem ${stopped}` : ''}${models.length ? '' : ', no model has any limit left: run again later'}`)
