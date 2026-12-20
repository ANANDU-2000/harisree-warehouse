/**
 * App icon entry point. Re-exports Lucide for the long tail and overrides the visible ones with the
 * outline glyph set (2px strokes, fills in when active) so every screen speaks one icon language.
 */
export * from 'lucide-react'
import { Settings as LucideGear } from 'lucide-react'
export {
  GPlus as Plus, GChevronLeft as ArrowLeft, GChevronLeft as ChevronLeft, GChevronRight as ChevronRight, GChevronDown as ChevronDown, GChevronUp as ChevronUp,
  GSearch as Search, GRefresh as RefreshCw, GTruck as Truck, GTrash as Trash2, GPurchases as ShoppingCart, GStock as Package, GStock as Boxes,
  GScan as QrCode, GScan as ScanLine, GScan as ScanBarcode, GDotsV as MoreVertical, GDotsH as MoreHorizontal, GWarn as AlertTriangle, GWarn as TriangleAlert,
  GAlert as AlertCircle, GAlert as CircleAlert, GPencil as Pencil, GInfo as Info, GCheckCircle as CheckCircle2, GCheckCircle as CircleCheck, GCheck as Check,
  GClose as X, GFilter as Filter, GFilter as SlidersHorizontal, GLogout as LogOut, GBell as Bell, GHome as Home, GHome as LayoutGrid,
  GReceipt as Receipt, GPurchases as ReceiptText, GSparkle as Sparkles, GSparkle as Bot, GTasks as ClipboardCheck, GTasks as ClipboardList, GContacts as Users,
  GCatalog as Tag, GClock as Clock, GCamera as Camera, GSort as ArrowUpDown,
} from './Glyph'
import type { ComponentType } from 'react'
import type { GlyphProps } from './Glyph'
export type LucideIcon = ComponentType<GlyphProps>

/** Settings = the gear/cog (Lucide outline, same weight as the glyph set); the sliders glyph stays the filter icon. */
export const Settings = LucideGear
export const GGear = ({ className, strokeWidth = 1.75, size }: GlyphProps) => <LucideGear className={className} strokeWidth={strokeWidth} size={size} aria-hidden="true" />
