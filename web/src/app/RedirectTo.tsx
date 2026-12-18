import { Navigate, useParams, useSearchParams } from 'react-router'

/** Param-aware redirects from app_router.dart (GoRoute redirect:). `:itemId` and ?name are carried over. */
export function RedirectTo({ to }: { to: (p: Record<string, string | undefined>, q: URLSearchParams) => string }) {
  const params = useParams()
  const [q] = useSearchParams()
  return <Navigate to={to(params, q)} replace />
}

/** /stock/:itemId/history -> /catalog/item/:id?tab=history[&name=…] */
export const stockHistoryTarget = (p: Record<string, string | undefined>, q: URLSearchParams) => {
  if (!p.itemId) return '/home'
  const name = q.get('name')
  return `/catalog/item/${p.itemId}${name ? `?tab=history&name=${encodeURIComponent(name)}` : '?tab=history'}`
}
/** /stock/intelligence/:itemId -> /catalog/item/:id?source=intelligence */
export const stockIntelligenceTarget = (p: Record<string, string | undefined>) => (p.itemId ? `/catalog/item/${p.itemId}?source=intelligence` : '/home')
