import type { ReactNode, SVGProps } from 'react'

/**
 * Solid glyph set (reference style: filled, rounded, single colour via currentColor).
 * Drop-in for Lucide in nav/tools: same className API, strokeWidth is accepted and ignored.
 */
export type GlyphProps = { className?: string; strokeWidth?: number } & Omit<SVGProps<SVGSVGElement>, "className">
export type Glyph = (p: GlyphProps) => ReactNode

const g = (body: ReactNode): Glyph => ({ className, ...rest }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true" focusable="false" {...rest}>{body}</svg>
)
const eo = (d: string) => <path fillRule="evenodd" clipRule="evenodd" d={d} />

export const GHome = g(<path d="M12 2.8 2.7 11a.9.9 0 0 0 .6 1.6H5V20a1.2 1.2 0 0 0 1.2 1.2H10v-5.6h4v5.6h3.8A1.2 1.2 0 0 0 19 20v-7.4h1.7a.9.9 0 0 0 .6-1.6z" />)
export const GStock = g(eo('M11.1 2.2 4 5.7A1.6 1.6 0 0 0 3 7.2v9.6c0 .6.4 1.2 1 1.4l7.1 3.6c.6.3 1.2.3 1.8 0l7.1-3.6c.6-.2 1-.8 1-1.4V7.2c0-.6-.4-1.2-1-1.5L12.9 2.2a1.8 1.8 0 0 0-1.8 0zM12 4.3l5.6 2.8L12 9.9 6.4 7.1zM5.2 8.9l5.8 2.9v7.6l-5.8-2.9zm13.6 0v7.6l-5.8 2.9v-7.6z'))
export const GReports = g(<><rect x="3" y="11.5" width="4.6" height="9.5" rx="1.3" /><rect x="9.7" y="3" width="4.6" height="18" rx="1.3" /><rect x="16.4" y="7.5" width="4.6" height="13.5" rx="1.3" /></>)
export const GPurchases = g(eo('M5.5 3h13A2.5 2.5 0 0 1 21 5.5v13a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-13A2.5 2.5 0 0 1 5.5 3zm5.5 3.5v4.6L9.2 9.3 7.8 10.7 12 14.9l4.2-4.2-1.4-1.4-1.8 1.8V6.5zM6.5 15.5v2h11v-2z'))
export const GSearch = g(eo('M10.5 3a7.5 7.5 0 1 0 4.4 13.6l4.3 4.3 1.8-1.8-4.3-4.3A7.5 7.5 0 0 0 10.5 3zm0 2.6a4.9 4.9 0 1 1 0 9.8 4.9 4.9 0 0 1 0-9.8z'))
export const GContacts = g(<><circle cx="9" cy="8" r="3.8" /><path d="M2 19.5c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5c0 .8-.7 1.5-1.5 1.5h-11c-.8 0-1.5-.7-1.5-1.5z" /><circle cx="17" cy="9" r="2.8" opacity=".7" /><path d="M17.5 14c2.6 0 4.5 1.6 4.5 4 0 .6-.5 1-1.1 1H18c.3-.5.5-1.1.5-1.8 0-1.2-.4-2.3-1.2-3.2z" opacity=".7" /></>)
export const GCatalog = g(eo('M3 4.2A1.2 1.2 0 0 1 4.2 3h7a1.2 1.2 0 0 1 .8.4l8.6 8.6a1.2 1.2 0 0 1 0 1.7l-6.9 6.9a1.2 1.2 0 0 1-1.7 0L3.4 12.1a1.2 1.2 0 0 1-.4-.8zm4.5 1.8a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z'))
export const GBell = g(<path d="M12 22a2.4 2.4 0 0 0 2.4-2.4H9.6A2.4 2.4 0 0 0 12 22zm7.2-6.6V11a7.2 7.2 0 0 0-5.7-7V3.2a1.5 1.5 0 0 0-3 0V4a7.2 7.2 0 0 0-5.7 7v4.4L3 17.6V19h18v-1.4z" />)
export const GSettings = g(<><rect x="3" y="5.5" width="18" height="2.4" rx="1.2" /><circle cx="15.5" cy="6.7" r="3" /><rect x="3" y="10.8" width="18" height="2.4" rx="1.2" /><circle cx="8" cy="12" r="3" /><rect x="3" y="16.1" width="18" height="2.4" rx="1.2" /><circle cx="14" cy="17.3" r="3" /></>)
export const GHelp = g(<><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.4" /><path d="M9.5 9.7a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .8-1 1.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /><circle cx="12" cy="16.8" r="1.3" /></>)
export const GSparkle = g(<><path d="M10.5 3l2 5.8 5.8 2-5.8 2-2 5.8-2-5.8-5.8-2 5.8-2z" /><path d="M18.5 14.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z" /></>)
export const GReceipt = g(eo('M6 2h12a1 1 0 0 1 1 1v19l-2.5-1.6L14 22l-2-1.6L10 22l-2.5-1.6L5 22V3a1 1 0 0 1 1-1zm2 5v2h8V7zm0 4v2h8v-2zm0 4v2h5v-2z'))
export const GScan = g(<><path d="M3 3h6v2.4H5.4V9H3zM15 3h6v6h-2.4V5.4H15zM3 15h2.4v3.6H9V21H3zM18.6 15H21v6h-6v-2.4h3.6z" /><rect x="7" y="7.5" width="2" height="9" rx=".6" /><rect x="11" y="7.5" width="1.6" height="9" rx=".6" /><rect x="14.2" y="7.5" width="2.8" height="9" rx=".6" /></>)
export const GTruck = g(<><path d="M2 6.2A1.2 1.2 0 0 1 3.2 5h10.6A1.2 1.2 0 0 1 15 6.2V8h3.2c.4 0 .8.2 1 .5l2.5 3.3c.2.2.3.5.3.7V16c0 .7-.5 1.2-1.2 1.2H2z" /><circle cx="7" cy="18" r="2.6" stroke="var(--glyph-cut,#fff)" strokeWidth="1.2" /><circle cx="17" cy="18" r="2.6" stroke="var(--glyph-cut,#fff)" strokeWidth="1.2" /></>)
export const GTasks = g(eo('M9 2h6a1 1 0 0 1 1 1v1h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V3a1 1 0 0 1 1-1zm-.8 11.2l1.4-1.4 1.6 1.6 3.6-3.6 1.4 1.4-5 5z'))
export const GPlus = g(<path d="M10.6 3h2.8v7.6H21v2.8h-7.6V21h-2.8v-7.6H3v-2.8h7.6z" />)
export const GSort = g(<path d="M8 4l4 4.5H9V20H7V8.5H4zM16 20l-4-4.5h3V4h2v11.5h3z" />)
export const GFilter = g(<><rect x="3" y="6" width="18" height="2.2" rx="1.1" /><rect x="6" y="11" width="12" height="2.2" rx="1.1" /><rect x="9" y="16" width="6" height="2.2" rx="1.1" /></>)
