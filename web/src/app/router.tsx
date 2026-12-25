import { BrandLoader } from '@/ui/BrandLoader'
import { lazy, Suspense, type ComponentType, type LazyExoticComponent, type ReactNode } from 'react'
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router'
import { AppShell } from '@/shell/AppShell'
import { RouteError } from './RouteError'
import { RouteGuard } from './guards'
import { NotFound } from './NotFound'
import { NotMigrated } from './NotMigrated'
import { RedirectTo, stockHistoryTarget, stockIntelligenceTarget } from './RedirectTo'
import { ALIASES, ROUTES, type RouteSpec } from './routeTable'

/**
 * Ported screens register here: path -> element. Everything else in ROUTES shows <NotMigrated/>.
 * When a screen is ported, add it here AND tick its row in AGENTS.md.
 */
const page = (C: LazyExoticComponent<ComponentType>) => (
  <Suspense fallback={<div className="grid min-h-[50dvh] place-items-center"><BrandLoader /></div>}>
    <C />
  </Suspense>
)
const PORTED: Record<string, ReactNode> = {
  '/splash': page(lazy(() => import('@/features/splash/SplashPage'))),
  '/login': page(lazy(() => import('@/features/auth/LoginPage'))),
  '/forgot-password': page(lazy(() => import('@/features/auth/ForgotPasswordPage'))),
  '/reset-password': page(lazy(() => import('@/features/auth/ResetPasswordPage'))),
  '/assistant': page(lazy(() => import('@/features/assistant/AssistantPage'))),
  '/purchase/scan-draft': page(lazy(() => import('@/features/purchase/ScanDraftPage'))),
  '/reports/ai': page(lazy(() => import('@/features/aiReports/AiReportPage'))),
  '/sales': page(lazy(() => import('@/features/sales/SalesListPage'))),
  '/sales/new': page(lazy(() => import('@/features/sales/SaleNewPage'))),
  '/sales/:id': page(lazy(() => import('@/features/sales/SaleDetailPage'))),
  '/home': page(lazy(() => import('@/features/home/HomePage'))),
  '/home/activity': page(lazy(() => import('@/features/home/HomeActivityPage'))),
  '/home/breakdown-more': page(lazy(() => import('@/features/home/HomeBreakdownPage'))),
  '/purchase': page(lazy(() => import('@/features/purchase/PurchaseHistoryPage'))),
  '/stock': page(lazy(() => import('@/features/stock/StockPage'))),
  '/purchase/detail/:purchaseId': page(lazy(() => import('@/features/purchase/PurchaseDetailPage'))),
  '/purchase/receive/:purchaseId': page(lazy(() => import('@/features/purchase/ReceivePage'))),
  '/purchase/new': page(lazy(() => import('@/features/purchase/PurchaseWizardPage'))),
  '/purchase/edit/:purchaseId': page(lazy(() => import('@/features/purchase/PurchaseWizardPage'))),
  '/stock/:itemId/history': <RedirectTo to={stockHistoryTarget} />,
  '/stock/intelligence/:itemId': <RedirectTo to={stockIntelligenceTarget} />,
  '/stock/changes': <Navigate to="/stock?tab=changes" replace />,
  '/stock/reorder-suggestions': <Navigate to="/stock/reorder" replace />,
  '/staff/deliveries': page(lazy(() => import('@/features/staff/StaffDeliveriesPage'))),
  '/staff/receive/:purchaseId': page(lazy(() => import('@/features/purchase/ReceivePage'))),
  '/staff/purchase-history': page(lazy(() => import('@/features/staff/StaffPurchaseHistoryPage'))),
  '/staff/purchase-history/:purchaseId': page(lazy(() => import('@/features/purchase/PurchaseDetailPage'))),
  '/staff/stock': page(lazy(() => import('@/features/stock/StockPage'))),
  '/staff/home': page(lazy(() => import('@/features/staff/StaffHomePage'))),
  '/staff/activity': page(lazy(() => import('@/features/staff/StaffActivityPage'))),
  '/staff/tasks-board': page(lazy(() => import('@/features/staff/StaffTasksPage'))),
  '/staff/items': page(lazy(() => import('@/features/staff/StaffItemGalleryPage'))),
  '/stock/low-stock': page(lazy(() => import('@/features/stock/LowStockPage'))),
  '/staff/low-stock': page(lazy(() => import('@/features/stock/LowStockPage'))),
  '/search': page(lazy(() => import('@/features/search/SearchPage'))),
  '/staff/search': page(lazy(() => import('@/features/search/SearchPage'))),
  '/staff/receive': <Navigate to="/staff/deliveries" replace />,
  '/staff/stock/changes': <Navigate to="/staff/stock?tab=changes" replace />,
  '/contacts': page(lazy(() => import('@/features/contacts/ContactsPage'))),
  '/contacts/supplier/new': page(lazy(() => import('@/features/contacts/ContactForms').then((m) => ({ default: m.SupplierCreatePage })))),
  '/suppliers/quick-create': page(lazy(() => import('@/features/contacts/ContactForms').then((m) => ({ default: m.SupplierCreatePage })))),
  '/brokers/quick-create': page(lazy(() => import('@/features/contacts/ContactForms').then((m) => ({ default: m.BrokerCreatePage })))),
  '/supplier/:supplierId': page(lazy(() => import('@/features/contacts/EntityDetail').then((m) => ({ default: m.SupplierDetailPage })))),
  '/broker/:brokerId': page(lazy(() => import('@/features/contacts/EntityDetail').then((m) => ({ default: m.BrokerDetailPage })))),
  '/settings': page(lazy(() => import('@/features/settings/SettingsPage'))),
  '/staff/settings': page(lazy(() => import('@/features/settings/SettingsPage'))),
  '/settings/help': page(lazy(() => import('@/features/settings/HelpPage'))),
  '/get-app': page(lazy(() => import('@/features/getApp/GetAppPage'))),
  '/connect/allow': page(lazy(() => import('@/features/connect/AllowPage'))),
  '/settings/connected-ai': page(lazy(() => import('@/features/connect/ConnectedPage'))),
  '/waiting': page(lazy(() => import('@/features/connect/WaitingPage'))),
  '/settings/ai-usage': page(lazy(() => import('@/features/settings/AiUsagePage'))),
  '/settings/credentials': page(lazy(() => import('@/features/settings/ConnectionsPage'))),
  '/settings/app-health': page(lazy(() => import('@/features/settings/AppHealthPage'))),
  '/settings/learning': page(lazy(() => import('@/features/settings/LearningPage'))),
  '/settings/about': <Navigate to="/settings/help#about" replace />,
  '/settings/business': page(lazy(() => import('@/features/settings/BusinessProfilePage'))),
  '/settings/users': page(lazy(() => import('@/features/settings/UsersPage'))),
  '/settings/users/:userId': page(lazy(() => import('@/features/settings/UserProfilePage'))),
  '/notifications': page(lazy(() => import('@/features/settings/NotificationsPage'))),
  '/catalog/item/create': page(lazy(() => import('@/features/catalog/CatalogItemForm').then((m) => ({ default: m.CatalogItemCreatePage })))),
  '/catalog/item/:itemId/edit': page(lazy(() => import('@/features/catalog/CatalogItemForm').then((m) => ({ default: m.ItemEditPage })))),
  '/catalog/taxonomy': page(lazy(() => import('@/features/catalog/TaxonomyPages').then((m) => ({ default: m.TaxonomyHubPage })))),
  '/catalog/new-category': page(lazy(() => import('@/features/catalog/TaxonomyPages').then((m) => ({ default: m.NewCategoryPage })))),
  '/catalog/category/:categoryId': page(lazy(() => import('@/features/catalog/TaxonomyPages').then((m) => ({ default: m.CategoryDetailPage })))),
  '/catalog/category/:categoryId/new-subcategory': page(lazy(() => import('@/features/catalog/TaxonomyPages').then((m) => ({ default: m.NewSubcategoryPage })))),
  '/catalog/category/:categoryId/type/:typeId': page(lazy(() => import('@/features/catalog/TaxonomyPages').then((m) => ({ default: m.TypeItemsPage })))),
  '/catalog/category/:categoryId/type/:typeId/add-item': page(lazy(() => import('@/features/catalog/TaxonomyPages').then((m) => ({ default: m.AddItemRedirect })))),
  '/stock/reorder': page(lazy(() => import('@/features/stock/ReorderPage'))),
  '/stock/opening-setup': page(lazy(() => import('@/features/stock/OpeningSetupPage'))),
  '/staff/tasks': page(lazy(() => import('@/features/operations/OperationsPages').then((m) => ({ default: m.ChecklistPage })))),
  '/operations/checklist': page(lazy(() => import('@/features/operations/OperationsPages').then((m) => ({ default: m.ChecklistPage })))),
  '/operations/usage': page(lazy(() => import('@/features/operations/OperationsPages').then((m) => ({ default: m.UsagePage })))),
  '/operations/owner-tasks': page(lazy(() => import('@/features/operations/OperationsPages').then((m) => ({ default: m.OwnerTasksPage })))),
  '/catalog/duplicates': page(lazy(() => import('@/features/catalog/CatalogHygienePages').then(m => ({ default: m. DuplicatesPage })))),
  '/catalog/missing-codes': page(lazy(() => import('@/features/catalog/CatalogHygienePages').then(m => ({ default: m. MissingCodesPage })))),
  '/catalog/setup-reorder-levels': page(lazy(() => import('@/features/catalog/CatalogHygienePages').then(m => ({ default: m. SetupReorderLevelsPage })))),
  '/supplier/:supplierId/ledger': page(lazy(() => import('@/features/contacts/EntityLedgerPage').then(m => ({ default: m. SupplierLedgerPage })))),
  '/broker/:brokerId/ledger': page(lazy(() => import('@/features/contacts/EntityLedgerPage').then(m => ({ default: m. BrokerLedgerPage })))),
  '/contacts/category': page(lazy(() => import('@/features/contacts/EntityLedgerPage').then(m => ({ default: m. CategoryItemsPage })))),
  '/supplier/:supplierId/batch-items': page(lazy(() => import('@/features/catalog/BatchItemsPage'))),
  '/catalog/quick-add': page(lazy(() => import('@/features/catalog/BatchItemsPage').then((m) => ({ default: m.QuickAddRedirect })))),
  '/stock/staff-purchases': page(lazy(() => import('@/features/stock/QuickPurchase').then((m) => ({ default: m.StaffPurchaseLogsPage })))),
  '/stock/today-feed': <Navigate to="/stock?tab=today" replace />,
  '/stock/movement': <Navigate to="/stock?tab=movement" replace />,
  '/stock/dead': <Navigate to="/reports?tab=stock&section=dead" replace />,
  '/stock/slow-moving': <Navigate to="/reports?tab=stock&section=slow" replace />,
  '/stock/fast-moving': <Navigate to="/reports?tab=stock&section=fast" replace />,
  '/barcode/scan': page(lazy(() => import('@/features/barcode/ScanPage'))),
  '/staff/scan': page(lazy(() => import('@/features/barcode/ScanPage'))),
  '/barcode/scan-history': page(lazy(() => import('@/features/barcode/ScanPage').then((m) => ({ default: m.ScanHistoryPage })))),
  '/barcode/print/:itemId': page(lazy(() => import('@/features/barcode/PrintPages').then((m) => ({ default: m.BarcodePrintPage })))),
  '/barcode/bulk-print': page(lazy(() => import('@/features/barcode/PrintPages').then((m) => ({ default: m.BulkPrintPage })))),
  '/barcode/audit-session': page(lazy(() => import('@/features/barcode/MorePages').then((m) => ({ default: m.AuditSessionPage })))),
  '/barcode/audit-summary': page(lazy(() => import('@/features/barcode/MorePages').then((m) => ({ default: m.AuditSummaryPage })))),
  '/stock/missing-barcodes': page(lazy(() => import('@/features/barcode/MorePages').then((m) => ({ default: m.MissingLabelsPage })))),
  '/catalog/quick-add-from-scan': page(lazy(() => import('@/features/barcode/MorePages').then((m) => ({ default: m.QuickCreateFromScanPage })))),
  '/item/:lookupKey': page(lazy(() => import('@/features/barcode/MorePages').then((m) => ({ default: m.PublicItemPage })))),
  '/scan/:token': page(lazy(() => import('@/features/barcode/MorePages').then((m) => ({ default: m.ScanTokenRedirect })))),
  '/purchase/scan': <Navigate to="/purchase/new" replace />,
  '/reports/item-detail': page(lazy(() => import('@/features/reports/ReportsPage').then((m) => ({ default: m.ReportItemDetailRedirect })))),
  '/reports': page(lazy(() => import('@/features/reports/ReportsPage'))),
  '/reports/item/:catalogItemId': page(lazy(() => import('@/features/reports/ReportsPage').then((m) => ({ default: m.ReportItemPage })))),
  '/reports/purchase/:purchaseId': page(lazy(() => import('@/features/reports/ReportsPage').then((m) => ({ default: m.ReportPurchaseRedirect })))),
  '/item-analytics/:itemKey': page(lazy(() => import('@/features/reports/ReportsPage').then((m) => ({ default: m.ItemAnalyticsRedirect })))),
  '/settings/owner-dashboard': page(lazy(() => import('@/features/settings/OwnerPages').then((m) => ({ default: m.OwnerDashboardPage })))),
  '/settings/backup': page(lazy(() => import('@/features/settings/OwnerPages').then((m) => ({ default: m.BackupPage })))),
  '/catalog': page(lazy(() => import('@/features/catalog/CatalogPage'))),
  '/catalog/item/:itemId': page(lazy(() => import('@/features/item/ItemDetailPage'))),
  '/catalog/item/:itemId/ledger': page(lazy(() => import('@/features/item/ItemLedgerPage'))),
  '/catalog/item/:itemId/timeline': page(lazy(() => import('@/features/item/ItemTimelinePage'))),
  '/catalog/item/:itemId/purchase-history': page(lazy(() => import('@/features/item/ItemHistoryPage'))),
}

const el = (spec: RouteSpec) => PORTED[spec.path] ?? <NotMigrated spec={spec} />
const byShell = (shell: RouteSpec['shell']): RouteObject[] =>
  ROUTES.filter((r) => r.shell === shell).map((r) => ({ path: r.path, element: el(r) }))

export const router = createBrowserRouter([
  {
    element: <RouteGuard />,
    errorElement: <RouteError />,
    children: [
      ...Object.entries(ALIASES).map(([from, to]) => ({ path: from, element: <Navigate to={to} replace /> })),
      ...byShell('none'),
      { element: <AppShell variant="owner" />, children: byShell('owner') },
      { element: <AppShell variant="staff" />, children: byShell('staff') },
      { path: '*', element: <NotFound /> },
    ],
  },
])
