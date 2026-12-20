import {
  BarChart3, Bell, Bot, Sparkles, Boxes, ClipboardList, FolderTree, HelpCircle, Home, LayoutGrid, Package, QrCode, Receipt, ReceiptText, Search, Settings, Truck, Users,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
}

/** shell_branch_provider.dart ShellBranch order + ownerShellNavLabel. */
export const OWNER_TABS: NavItem[] = [
  { label: 'Home', to: '/home', icon: LayoutGrid },
  { label: 'Stock', to: '/stock', icon: Package },
  { label: 'Reports', to: '/reports', icon: BarChart3 },
  { label: 'Purchases', to: '/purchase', icon: ReceiptText },
  { label: 'Search', to: '/search', icon: Search },
]

/** owner_shell_nav.dart ownerShellSecondaryDestinations (caption "Manage"). */
export const OWNER_MANAGE: NavItem[] = [
  { label: 'Assistant', to: '/assistant', icon: Bot },
  { label: 'AI report', to: '/reports/ai', icon: Sparkles },
  { label: 'Sales', to: '/sales', icon: Receipt },
  { label: 'Catalog', to: '/catalog', icon: FolderTree },
  { label: 'Contacts', to: '/contacts', icon: Users },
  { label: 'Barcode tools', to: '/barcode/scan', icon: QrCode },
  { label: 'Notifications', to: '/notifications', icon: Bell },
  { label: 'Settings', to: '/settings', icon: Settings },
  { label: 'Help & guide', to: '/settings/help', icon: HelpCircle },
]

/** staff_shell_branch_provider.dart + staff_shell_nav.dart. */
export const STAFF_TABS: NavItem[] = [
  { label: 'Home', to: '/staff/home', icon: Home },
  { label: 'Stock', to: '/staff/stock', icon: Boxes },
  { label: 'Scan', to: '/staff/scan', icon: QrCode },
  { label: 'Search', to: '/staff/search', icon: Search },
  { label: 'Deliveries', to: '/staff/deliveries', icon: Truck },
  { label: 'Tasks', to: '/staff/tasks', icon: ClipboardList },
]

/** Desktop sidebar "Main" group order (phone bottom bar keeps OWNER_TABS). */
const pick = (to: string): NavItem => [...OWNER_TABS, ...OWNER_MANAGE].find((i) => i.to === to) as NavItem
export const OWNER_MAIN: NavItem[] = ['/home', '/stock', '/purchase', '/reports', '/contacts', '/search'].map(pick)
