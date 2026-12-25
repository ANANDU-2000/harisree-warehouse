import { useEffect, useState, type RefObject } from 'react'

/** Reads the first <h1> inside `ref` (the page's own title, kept sr-only) so the top bar is the only visible title. */
export function usePageH1(ref: RefObject<HTMLElement | null>, key: string): string {
  const [text, setText] = useState('')
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setText(el.querySelector('h1')?.textContent?.trim() ?? '')
    read()
    const mo = new MutationObserver(read)
    mo.observe(el, { childList: true, subtree: true, characterData: true })
    return () => mo.disconnect()
  }, [ref, key])
  return text
}

/** Addresses that have pages below them but no page of their own. */
const ABOVE: Record<string, string> = { supplier: '/contacts', suppliers: '/contacts', broker: '/contacts', brokers: '/contacts', barcode: '/stock', operations: '/home', 'item-analytics': '/reports' }

/** Parent route for a sub-page when there is no in-app history to go back to (deep link / reload). */
export function parentPath(loc: string, home: string): string {
  const parts = loc.split('/').filter(Boolean), first = parts[0] ?? ''
  if (parts.length <= 1 || first === 'staff') return home
  const record = /^(\/(?:catalog\/item|supplier|broker)\/[^/]+)\/./.exec(loc) // a page of one item, supplier or broker: back to that record
  return record?.[1] ?? ABOVE[first] ?? `/${first}`
}

export function hasHistory(): boolean {
  const idx = (window.history.state as { idx?: number } | null)?.idx
  return typeof idx === 'number' && idx > 0
}
