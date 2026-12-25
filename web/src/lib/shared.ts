/** What another app sent with Share → Harisree: photos, a PDF or text. The service worker (sw.ts) puts it here; it is read once and then gone. */
export const SHARED = 'shared'
const FRESH = 15 * 60_000

export async function takeShared(): Promise<{ files: File[]; text: string }> {
  const out = { files: [] as File[], text: '' }
  if (!('caches' in window)) return out
  const c = await caches.open(SHARED)
  const at = Number(await (await c.match('/shared/at'))?.text() ?? 0)
  if (Date.now() - at < FRESH) {
    out.text = (await (await c.match('/shared/text'))?.text()) ?? ''
    for (let i = 0; i < 4; i++) {
      const b = await (await c.match(`/shared/${i}`))?.blob()
      if (b) out.files.push(new File([b], `page-${i + 1}`, { type: b.type }))
    }
  }
  await caches.delete(SHARED)
  return out
}
