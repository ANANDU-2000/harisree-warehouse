/** Photos, a PDF or the text of a notebook or bill: made small, read by the server into forms, and opened one after the other. */
import { ApiError, api, bizPath } from '@/api/client'
import type { ItemCardData, SavedItem } from './itemDraft'
import type { Card, Draft } from './purchaseDraft'

export const MAX_PAGES = 4
export type PhotoStep = { kind: 'items'; card: ItemCardData } | { kind: 'purchase'; card: Card; draft: Draft }
export interface PhotoResult { steps: PhotoStep[]; known: string[]; message?: string }

/** At most 2000px JPEG, turned the right way up: phone photos are 5 to 10 MB and the server takes 8. */
async function toJpeg(file: File): Promise<string> {
  const bmp = await createImageBitmap(file).catch(() => { throw new ApiError(422, 'This file is not a photo that can be read. Use a JPG, a PNG or a PDF.') })
  const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k)
  c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  return c.toDataURL('image/jpeg', 0.85)
}

export const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
async function asIs(file: File): Promise<string> {
  if (file.size > 8 * 1024 * 1024) throw new ApiError(422, 'This PDF is too big. Send one of up to 8 MB, or take a photo.')
  return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => bad(new ApiError(422, 'This file could not be opened.')); r.readAsDataURL(file) })
}

export async function readPhotos(bid: string, files: File[]): Promise<PhotoResult> {
  const images = await Promise.all(files.slice(0, MAX_PAGES).map((f) => (isPdf(f) ? asIs(f) : toJpeg(f))))
  return api<PhotoResult>(bizPath(bid, '/agent/photo'), { method: 'POST', body: { images }, timeoutMs: 100_000 })
}
export const readText = (bid: string, text: string) => api<PhotoResult>(bizPath(bid, '/agent/photo'), { method: 'POST', body: { text: text.slice(0, 20_000) }, timeoutMs: 100_000 })

/** Purchases that wait get the items just made from the same photo, whatever name they were saved with. */
export function withSaved(steps: PhotoStep[], saved: SavedItem[] = []): PhotoStep[] {
  const id = new Map(saved.flatMap((i) => (i.ref ? [[i.ref, i.id] as const] : [])))
  if (!id.size) return steps
  return steps.map((s) => (s.kind === 'items' ? s : { ...s, draft: { ...s.draft, lines: s.draft.lines.map((l) => (l.ref && id.has(l.ref) ? { ...l, catalog_item_id: id.get(l.ref) } : l)) } }))
}
