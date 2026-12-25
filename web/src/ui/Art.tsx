/** Original SVG illustrations in the brand palette: blue #0077c8, light blue, amber. 120x96 viewBox, decorative. */
type ArtProps = { size?: number; className?: string }
const wrap = (size: number, className: string | undefined, children: React.ReactNode) => (
  <svg width={size} height={(size * 96) / 120} viewBox="0 0 120 96" fill="none" aria-hidden="true" className={className}>
    <ellipse cx="60" cy="88" rx="38" ry="5" fill="#1a1a1a" opacity=".07" />
    {children}
  </svg>
)

export function ArtNoResults({ size = 120, className }: ArtProps) {
  return wrap(size, className, <>
    <circle cx="54" cy="44" r="26" fill="#eaf4fc" stroke="#0077c8" strokeWidth="3" />
    <path d="M73 63l18 18" stroke="#0077c8" strokeWidth="6" strokeLinecap="round" />
    <path d="M44 38l20 12M64 38L44 50" stroke="#f2b33d" strokeWidth="4" strokeLinecap="round" />
  </>)
}

export function ArtOffline({ size = 120, className }: ArtProps) {
  return wrap(size, className, <>
    <path d="M34 62a16 16 0 0 1 2-31 22 22 0 0 1 42-4 18 18 0 0 1 6 35z" fill="#eaf4fc" stroke="#0077c8" strokeWidth="3" strokeLinejoin="round" />
    <path d="M44 52l32 22" stroke="#b42318" strokeWidth="5" strokeLinecap="round" />
    <circle cx="60" cy="48" r="3" fill="#0077c8" />
  </>)
}

export function ArtSuccess({ size = 120, className }: ArtProps) {
  return wrap(size, className, <>
    <circle cx="60" cy="46" r="30" fill="#e3f5ec" />
    <circle cx="60" cy="46" r="22" fill="#008060" />
    <path d="M49 46l8 8 15-17" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    <g stroke="#f2b33d" strokeWidth="3" strokeLinecap="round"><path d="M22 20l5 5M98 20l-5 5M16 52h7M97 52h7M30 78l4-4M90 78l-4-4" /></g>
  </>)
}

export function ArtEmptyBox({ size = 120, className }: ArtProps) {
  return wrap(size, className, <>
    <path d="M24 38l36-16 36 16v34l-36 16-36-16z" fill="#eaf4fc" stroke="#0077c8" strokeWidth="3" strokeLinejoin="round" />
    <path d="M24 38l36 16 36-16M60 54v34" stroke="#0077c8" strokeWidth="3" strokeLinejoin="round" />
    <path d="M42 30l36 16" stroke="#f2b33d" strokeWidth="4" strokeLinecap="round" />
  </>)
}
