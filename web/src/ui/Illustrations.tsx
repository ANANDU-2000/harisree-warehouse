/** Small empty-state illustrations (inline SVG, theme colours via CSS variables). */
export type ArtKind = 'stock' | 'scan' | 'ok' | 'bell'

const P = 'var(--color-primary, #0E4F46)'
const SOFT = 'var(--color-primary-soft, #DCEFE9)'

export function Illustration({ kind, size = 96 }: { kind: ArtKind; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 96 96', fill: 'none', 'aria-hidden': true as const, className: 'shrink-0' }
  if (kind === 'stock') return (
    <svg {...common}><circle cx="48" cy="48" r="44" fill={SOFT} /><path d="M20 38 48 24l28 14v28L48 80 20 66z" stroke={P} strokeWidth="3" strokeLinejoin="round" /><path d="M20 38l28 14 28-14M48 52v28" stroke={P} strokeWidth="3" strokeLinejoin="round" /></svg>
  )
  if (kind === 'scan') return (
    <svg {...common}><circle cx="48" cy="48" r="44" fill={SOFT} /><path d="M26 36v-8a2 2 0 0 1 2-2h8M60 26h8a2 2 0 0 1 2 2v8M70 60v8a2 2 0 0 1-2 2h-8M36 70h-8a2 2 0 0 1-2-2v-8" stroke={P} strokeWidth="3" strokeLinecap="round" /><path d="M34 40v16M40 40v16M47 40v16M53 40v16M60 40v16" stroke={P} strokeWidth="3" strokeLinecap="round" /></svg>
  )
  if (kind === 'ok') return (
    <svg {...common}><circle cx="48" cy="48" r="44" fill={SOFT} /><circle cx="48" cy="48" r="24" stroke={P} strokeWidth="3" /><path d="m37 49 8 8 15-17" stroke={P} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /></svg>
  )
  return (
    <svg {...common}><circle cx="48" cy="48" r="44" fill={SOFT} /><path d="M32 60h32l-4-7V44a12 12 0 0 0-24 0v9z" stroke={P} strokeWidth="3" strokeLinejoin="round" /><path d="M43 66a5 5 0 0 0 10 0" stroke={P} strokeWidth="3" strokeLinecap="round" /></svg>
  )
}
