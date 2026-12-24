import { GGear as GSettings } from '@/ui/icons'
import { GBell, GCatalog, GContacts, GHelp, GHome, GInsights, GPurchases, GReceipt, GReports, GScan, GSearch, GSparkle, GStock, GTasks, GTruck, type Glyph } from '@/ui/Glyph'

export interface NavItem {
  label: string
  to: string
  icon: Glyph
}

/** shell_branch_provider.dart ShellBranch order + ownerShellNavLabel. */
export const OWNER_TABS: NavItem[] = [
  { label: 'Home', to: '/home', icon: GHome },
  { label: 'Stock', to: '/stock', icon: GStock },
  { label: 'Reports', to: '/reports', icon: GReports },
  { label: 'Purchases', to: '/purchase', icon: GPurchases },
  { label: 'Search', to: '/search', icon: GSearch },
]

/** owner_shell_nav.dart ownerShellSecondaryDestinations (caption "Manage"). */
export const OWNER_MANAGE: NavItem[] = [
  { label: 'Assistant', to: '/assistant', icon: GSparkle },
  { label: 'AI report', to: '/reports/ai', icon: GInsights },
  { label: 'Sales', to: '/sales', icon: GReceipt },
  { label: 'Catalog', to: '/catalog', icon: GCatalog },
  { label: 'Contacts', to: '/contacts', icon: GContacts },
  { label: 'Barcode tools', to: '/barcode/scan', icon: GScan },
  { label: 'Notifications', to: '/notifications', icon: GBell },
  { label: 'Settings', to: '/settings', icon: GSettings },
  { label: 'User guide', to: '/settings/help', icon: GHelp },
]

/** staff_shell_branch_provider.dart + staff_shell_nav.dart. */
export const STAFF_TABS: NavItem[] = [
  { label: 'Home', to: '/staff/home', icon: GHome },
  { label: 'Stock', to: '/staff/stock', icon: GStock },
  { label: 'Scan', to: '/staff/scan', icon: GScan },
  { label: 'Search', to: '/staff/search', icon: GSearch },
  { label: 'Deliveries', to: '/staff/deliveries', icon: GTruck },
  { label: 'Tasks', to: '/staff/tasks', icon: GTasks },
]

/** The shared pages staff may open, shown under their own tabs. */
export const STAFF_MORE = ['/assistant', '/settings', '/settings/help']

/** Desktop sidebar "Main" group order (phone bottom bar keeps OWNER_TABS). */
const pick = (to: string): NavItem => [...OWNER_TABS, ...OWNER_MANAGE].find((i) => i.to === to) as NavItem
export const OWNER_MAIN: NavItem[] = ['/home', '/stock', '/purchase', '/reports', '/contacts', '/search'].map(pick)
