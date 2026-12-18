import { useSyncExternalStore } from 'react'

/** DESIGN.md breakpoints: phone <600, tablet 600–1023, desktop ≥1024. */
export type Breakpoint = 'phone' | 'tablet' | 'desktop'
const q = (min: number) => `(min-width: ${min}px)`

function current(): Breakpoint {
  if (typeof window === 'undefined') return 'desktop'
  if (window.matchMedia(q(1024)).matches) return 'desktop'
  if (window.matchMedia(q(600)).matches) return 'tablet'
  return 'phone'
}

function subscribe(cb: () => void) {
  const mqs = [window.matchMedia(q(600)), window.matchMedia(q(1024))]
  mqs.forEach((m) => m.addEventListener('change', cb))
  return () => mqs.forEach((m) => m.removeEventListener('change', cb))
}

export function useBreakpoint(): Breakpoint {
  return useSyncExternalStore(subscribe, current, () => 'desktop')
}
