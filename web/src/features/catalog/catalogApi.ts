/** Port of core/api/hexa_api_catalog.dart + providers/catalog_providers.dart + catalog_taxonomy_utils.dart (category side). */
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { api, bizPath } from '@/api/client'
import { useBusinessId } from '@/auth/session'

export type Row = Record<string, unknown>
const arr = (d: unknown): Row[] => (Array.isArray(d) ? (d as Row[]) : [])

export const catalogKeys = {
  categories: (bid: string) => ['catalog', bid, 'categories'] as const,
  items: (bid: string) => ['catalog', bid, 'items'] as const,
  typesIndex: (bid: string) => ['catalog', bid, 'types-index'] as const,
}

export const listItemCategories = (bid: string, signal?: AbortSignal) => api<unknown>(bizPath(bid, '/item-categories'), { signal }).then(arr)
export const listCategoryTypesIndex = (bid: string, signal?: AbortSignal) => api<unknown>(bizPath(bid, '/category-types-index'), { signal }).then(arr)

/** listCatalogItems: pages of 500 until a short page (max 50 pages). */
export async function listCatalogItems(bid: string, signal?: AbortSignal, f: { categoryId?: string; typeId?: string } = {}): Promise<Row[]> {
  const out: Row[] = []
  const perPage = 500
  for (let page = 1; page <= 50; page++) {
    const chunk = arr(await api<unknown>(bizPath(bid, '/catalog-items'), { signal, query: { page, per_page: perPage, category_id: f.categoryId || undefined, type_id: f.typeId || undefined } }))
    if (!chunk.length) break
    out.push(...chunk)
    if (chunk.length < perPage) break
  }
  return out
}
export const createItemCategory = (bid: string, name: string) => api<Row>(bizPath(bid, '/item-categories'), { method: 'POST', body: { name } })
export const updateItemCategory = (bid: string, id: string, name: string) => api<Row>(bizPath(bid, `/item-categories/${id}`), { method: 'PATCH', body: { name } })
export const deleteItemCategory = (bid: string, id: string) => api<unknown>(bizPath(bid, `/item-categories/${id}`), { method: 'DELETE' })
export const createCategoryType = (bid: string, categoryId: string, name: string) => api<Row>(bizPath(bid, `/item-categories/${categoryId}/category-types`), { method: 'POST', body: { name } })

const STALE = 3 * 60_000
export function useItemCategories() {
  const bid = useBusinessId()
  return useQuery({ queryKey: catalogKeys.categories(bid), enabled: !!bid, staleTime: STALE, retry: 1, queryFn: ({ signal }) => listItemCategories(bid, signal) })
}
export function useCatalogItems() {
  const bid = useBusinessId()
  return useQuery({ queryKey: catalogKeys.items(bid), enabled: !!bid, staleTime: STALE, retry: 1, queryFn: ({ signal }) => listCatalogItems(bid, signal) })
}
export function useCategoryTypesIndex() {
  const bid = useBusinessId()
  return useQuery({ queryKey: catalogKeys.typesIndex(bid), enabled: !!bid, staleTime: 5 * 60_000, retry: 1, queryFn: ({ signal }) => listCategoryTypesIndex(bid, signal) })
}

/** typeCountForCategory / typesForCategory */
export const typeCountForCategory = (index: Row[], categoryId: string) => index.filter((t) => String(t.category_id ?? '') === categoryId).length
export const typesForCategory = (index: Row[], categoryId: string) => index.filter((t) => String(t.category_id ?? '') === categoryId)

/** invalidateCatalogTaxonomy: categories, types index and items. */
export function invalidateCatalogTaxonomy(qc: QueryClient, bid: string) {
  void qc.invalidateQueries({ queryKey: catalogKeys.categories(bid) })
  void qc.invalidateQueries({ queryKey: catalogKeys.typesIndex(bid) })
  void qc.invalidateQueries({ queryKey: catalogKeys.items(bid) })
}

/** Splits `text` on the query words (longest first) for highlightSearchQuery. */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length)
  if (!text || !words.length) return [{ text, hit: false }]
  const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi')
  const out: { text: string; hit: boolean }[] = []
  let last = 0
  for (const m of text.matchAll(re)) {
    if (m[0] === '') continue
    if (m.index! > last) out.push({ text: text.slice(last, m.index), hit: false })
    out.push({ text: m[0], hit: true })
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false })
  return out
}
