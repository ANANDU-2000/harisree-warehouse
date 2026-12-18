/** Ported from redesign-v2 core/search/catalog_fuzzy.dart + core/utils/string_distance.dart. */
export const CATALOG_FUZZY_SEARCH_MAX = 8

export function levenshtein(a: string, b: string): number {
  if (!a) return b.length
  if (!b) return a.length
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0)
    cur[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      cur[j] = Math.min(cur[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost)
    }
    prev = cur
  }
  return prev[b.length]!
}

export const normalizeCatalogSearch = (s: string) => s.toLowerCase().trim().replace(/\s+/g, ' ')

export function catalogFuzzyScore(query: string, candidate: string): number {
  const q = normalizeCatalogSearch(query)
  const c = normalizeCatalogSearch(candidate)
  if (!q) return 100
  if (!c) return 0
  if (c.includes(q)) return 100
  const qWords = q.split(' ').filter(Boolean)
  const cWords = c.split(' ').filter(Boolean)
  if (qWords.length && cWords.length) {
    const hits = qWords.filter((qw) => cWords.some((cw) => cw.startsWith(qw) || qw.startsWith(cw))).length
    if (hits === qWords.length) return 82
  }
  if (Math.max(q.length, c.length) > 48) return 0
  return Math.max(0, 70 - levenshtein(q, c) * 4)
}

export function catalogFuzzyRank<T>(
  query: string,
  items: T[],
  labelOf: (t: T) => string,
  { minScore = 42, limit = CATALOG_FUZZY_SEARCH_MAX }: { minScore?: number; limit?: number } = {},
): T[] {
  const q = normalizeCatalogSearch(query)
  if (!q) return [...items]
  const scored = items.map((item) => ({ item, score: catalogFuzzyScore(q, labelOf(item)) })).filter((e) => e.score >= minScore)
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const al = normalizeCatalogSearch(labelOf(a.item))
    const bl = normalizeCatalogSearch(labelOf(b.item))
    if ((al === q) !== (bl === q)) return al === q ? -1 : 1
    if (al.startsWith(q) !== bl.startsWith(q)) return al.startsWith(q) ? -1 : 1
    return al < bl ? -1 : al > bl ? 1 : 0
  })
  return scored.slice(0, limit).map((e) => e.item)
}
