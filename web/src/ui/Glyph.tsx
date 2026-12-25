import type { ReactNode, SVGProps } from 'react'

/**
 * Outline glyph set (2px round strokes, 24 grid). `filled` gives the solid active state used by the tab bar.
 * Drop-in for Lucide in nav and tools: same className API.
 */
export type GlyphProps = { className?: string; filled?: boolean; strokeWidth?: number; size?: number | string } & Omit<SVGProps<SVGSVGElement>, 'className'>
export type Glyph = (p: GlyphProps) => ReactNode

const g = (body: ReactNode): Glyph => ({ className, filled, strokeWidth = 2, size, ...rest }) => (
  <svg width={size ?? (className && /(^| )(size|w|h)-/.test(className) ? undefined : 24)} height={size ?? (className && /(^| )(size|w|h)-/.test(className) ? undefined : 24)} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={filled ? Math.max(strokeWidth, 2.2) : strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={className} style={{ ['--glyph-cut' as string]: filled ? 'var(--color-card, #fff)' : 'currentColor' }} aria-hidden="true" focusable="false" {...rest}>{body}</svg>
)

export const GHome = g(<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-4.5v-6.5h-7V21H4a1 1 0 0 1-1-1z" />)
export const GStock = g(<><path d="M12 3 4 7v10l8 4 8-4V7z" /><path d="m4 7 8 4 8-4M12 11v10" stroke="var(--glyph-cut, #fff)" /></>)
export const GReports = g(<><rect x="3" y="12" width="4" height="9" rx="1" /><rect x="10" y="3" width="4" height="18" rx="1" /><rect x="17" y="8" width="4" height="13" rx="1" /></>)
export const GGrid = g(<><rect x="3" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" /><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" /><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" /></>)
export const GPurchases = g(<><rect x="3" y="3" width="18" height="18" rx="4" /><path d="M12 7.500v6m-3-3 3 3 3-3M7.5 17h9" stroke="var(--glyph-cut, currentColor)" /></>)
export const GSearch = g(<><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>)
export const GContacts = g(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.3 2.9-5.5 6.5-5.500s6.5 2.2 6.5 5.500z" /><path d="M16 5.200a3 3 0 0 1 0 5.600M18 14.800c2.2.6 3.5 2.3 3.5 5.200h-3" /></>)
export const GCatalog = g(<><path d="M3 4h8l9.5 9.5-7 7L4 11z" /><circle cx="7.5" cy="8.5" r="1.2" fill="currentColor" /></>)
export const GBell = g(<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" />)
export const GSettings = g(<><path d="M4 7h9M17 7h3M4 17h3M11 17h9M4 12h3m4 0h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /><circle cx="9" cy="12" r="2" /></>)
export const GHelp = g(<><circle cx="12" cy="12" r="9" /><path d="M9.5 9.500a2.5 2.5 0 1 1 3.5 2.300c-.7.4-1 .8-1 1.7" /><circle cx="12" cy="17" r=".6" fill="currentColor" /></>)
export const GSparkle = g(<><path d="M10.5 3.5 12.3 9l5.5 1.8-5.5 1.8-1.8 5.5-1.8-5.500L3.2 10.8 8.7 9z" /><path d="m18.5 15 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" /></>)
export const GInsights = g(<><path d="M4 20h16M7 16v-4M12 16v-6M17 16v-3" /><path d="m17 3 .9 2.1L20 6l-2.1.9L17 9l-.9-2.1L14 6l2.1-.9z" /></>)
export const GReceipt = g(<><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></>)
export const GScan = g(<><path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M7 12h10" /></>)
export const GTruck = g(<><path d="M2 6h12v10H2zM14 9h4l3 3v4h-7" /><circle cx="7" cy="17.5" r="2" fill="var(--color-card, #fff)" /><circle cx="17" cy="17.5" r="2" fill="var(--color-card, #fff)" /></>)
export const GTasks = g(<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 3h6v3H9zM9 13l2 2 4-4" /></>)
export const GPlus = g(<path d="M12 5v14M5 12h14" />)
export const GSort = g(<path d="M8 20V4M4 8l4-4 4 4M16 4v16m-4-4 4 4 4-4" />)
export const GFilter = g(<path d="M4 7h16M7 12h10M10 17h4" />)
export const GChevronLeft = g(<path d="m15 5-7 7 7 7" />)
export const GChevronRight = g(<path d="m9 5 7 7-7 7" />)
export const GChevronDown = g(<path d="m5 9 7 7 7-7" />)
export const GChevronUp = g(<path d="m5 15 7-7 7 7" />)
export const GCheck = g(<path d="m4.5 12.5 5 5L20 7" />)
export const GClose = g(<path d="M5 5l14 14M19 5 5 19" />)
export const GDotsH = g(<><circle cx="5" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="19" cy="12" r="1.3" fill="currentColor" /></>)
export const GDotsV = g(<><circle cx="12" cy="5" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="19" r="1.3" fill="currentColor" /></>)
export const GTrash = g(<path d="M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" />)
export const GPencil = g(<path d="M4 20h4L19.5 8.500a2.8 2.8 0 0 0-4-4L4 16zM14 6l4 4" />)
export const GRefresh = g(<path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5" />)
export const GInfo = g(<><circle cx="12" cy="12" r="9" /><path d="M12 11v6" /><circle cx="12" cy="7.5" r=".6" fill="currentColor" /></>)
export const GAlert = g(<><circle cx="12" cy="12" r="9" /><path d="M12 7v6" /><circle cx="12" cy="16.5" r=".6" fill="currentColor" /></>)
export const GWarn = g(<><path d="M12 3.5 2.5 20h19z" /><path d="M12 10v4.5" /><circle cx="12" cy="17.3" r=".6" fill="currentColor" /></>)
export const GCheckCircle = g(<><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></>)
export const GLogout = g(<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 8l4 4-4 4M20 12H9" />)
export const GClock = g(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>)
export const GCamera = g(<><path d="M4 8h3l1.5-2h7L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>)
export const GBox = GStock
