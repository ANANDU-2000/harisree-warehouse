import { clsx } from 'clsx'

/**
 * Brand loader: three cartons drop in and stack, then reset. Pure SVG + CSS (no library).
 * Honours prefers-reduced-motion (shows the finished stack, no movement).
 */
export function BrandLoader({ size = 72, label, className }: { size?: number; label?: string; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={clsx('flex flex-col items-center gap-2', className)}>
      <svg width={size} height={size} viewBox="0 0 72 72" fill="none" aria-hidden="true">
        <style>{`
          .bl-box{transform-box:fill-box;transform-origin:center;animation:bl-drop 1.8s cubic-bezier(.3,.7,.2,1) infinite}
          .bl-b2{animation-delay:.25s}.bl-b3{animation-delay:.5s}
          @keyframes bl-drop{0%{transform:translateY(-34px);opacity:0}18%{opacity:1}34%,78%{transform:translateY(0);opacity:1}100%{transform:translateY(0);opacity:0}}
          .bl-shadow{animation:bl-sh 1.8s ease-in-out infinite;transform-box:fill-box;transform-origin:center}
          @keyframes bl-sh{0%,100%{opacity:.25;transform:scaleX(.8)}50%{opacity:.4;transform:scaleX(1)}}
          @media (prefers-reduced-motion:reduce){.bl-box,.bl-shadow{animation:none;opacity:1}}
        `}</style>
        <ellipse className="bl-shadow" cx="36" cy="64" rx="22" ry="3.5" fill="#1a1a1a" opacity=".3" />
        <g className="bl-box">
          <rect x="10" y="44" width="24" height="18" rx="3" fill="#008060" />
          <path d="M10 50h24" stroke="#fff" strokeOpacity=".35" strokeWidth="1.5" />
          <rect x="19" y="44" width="6" height="6" rx="1" fill="#fff" fillOpacity=".35" />
        </g>
        <g className="bl-box bl-b2">
          <rect x="38" y="44" width="24" height="18" rx="3" fill="#3cbe81" />
          <path d="M38 50h24" stroke="#fff" strokeOpacity=".4" strokeWidth="1.5" />
          <rect x="47" y="44" width="6" height="6" rx="1" fill="#fff" fillOpacity=".4" />
        </g>
        <g className="bl-box bl-b3">
          <rect x="24" y="25" width="24" height="18" rx="3" fill="#f2b33d" />
          <path d="M24 31h24" stroke="#fff" strokeOpacity=".5" strokeWidth="1.5" />
          <rect x="33" y="25" width="6" height="6" rx="1" fill="#fff" fillOpacity=".5" />
        </g>
      </svg>
      {label ? <p className="text-sm font-medium text-muted">{label}</p> : <span className="sr-only">Loading</span>}
    </div>
  )
}

/** Small inline spinner for buttons: a green arc that rotates. */
export function SpinnerSvg({ className }: { className?: string }) {
  return (
    <svg className={clsx('animate-spin', className)} width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}
