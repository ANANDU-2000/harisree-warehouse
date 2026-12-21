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

/** Parent route for a sub-page when there is no in-app history to go back to (deep link / reload). */
export function parentPath(loc: string, home: string): string {
  const parts = loc.split('/').filter(Boolean)
  if (parts.length <= 1 || parts[0] === 'staff') return home
  return `/${parts[0]}`
}

export function hasHistory(): boolean {
  const idx = (window.history.state as { idx?: number } | null)?.idx
  return typeof idx === 'number' && idx > 0
}
