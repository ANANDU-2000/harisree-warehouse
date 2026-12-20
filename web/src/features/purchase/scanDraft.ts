/** Bill-photo draft: fuzzy catalog matching and the hand-off from the scan screen to the purchase wizard.
 *  The scan only proposes lines. The wizard still shows them for review and the user saves. */
export interface ScanLine { catalogItemId: string; qty: number; unit: string; rate: number }
export interface ScanHandoff { supplierName: string | null; billNo: string | null; lines: ScanLine[] }

const KEY = 'harisree.scanDraft'
const STOP = new Set(['and', 'the', 'of', 'new', 'pack', 'packet'])

const tokens = (s: string) =>
  s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((t) => t && !STOP.has(t))

/** 0..1 similarity between a bill name and a catalog name (token overlap, substring-aware). */
export function nameScore(a: string, b: string): number {
  const ta = tokens(a), tb = tokens(b)
  if (!ta.length || !tb.length) return 0
  const sb = new Set(tb)
  const hit = ta.filter((t) => sb.has(t) || tb.some((u) => u.length > 3 && t.length > 3 && (u.startsWith(t) || t.startsWith(u)))).length
  return hit / Math.max(ta.length, tb.length)
}

export interface Named { id: string; name: string }
/** Best match at or above `min`, else null. Ties go to the shorter (more exact) catalog name. */
export function bestMatch<T extends Named>(name: string, rows: T[], min = 0.5): T | null {
  let best: T | null = null, bs = 0
  for (const r of rows) {
    const sc = nameScore(name, r.name)
    if (sc > bs || (sc === bs && best && sc > 0 && r.name.length < best.name.length)) { best = r; bs = sc }
  }
  return bs >= min ? best : null
}

export function saveScanHandoff(h: ScanHandoff) { sessionStorage.setItem(KEY, JSON.stringify(h)) }
export function takeScanHandoff(): ScanHandoff | null {
  const raw = sessionStorage.getItem(KEY)
  sessionStorage.removeItem(KEY)
  if (!raw) return null
  try {
    const h = JSON.parse(raw) as ScanHandoff
    return Array.isArray(h.lines) ? h : null
  } catch { return null }
}
