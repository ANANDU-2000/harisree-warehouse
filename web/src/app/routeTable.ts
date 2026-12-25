/**
 * Every route of the Flutter app (source/redesign-v2 flutter_app/lib/core/router/app_router.dart), with the Dart page
 * it must be ported from. A route without `element` in router.tsx renders <NotMigrated/>.
 * Keep in sync with the AGENTS.md checklist.
 */
export type Phase = 1 | 2 | 3 | 4
export type Shell = 'owner' | 'staff' | 'none'
export interface RouteSpec {
  path: string
  source: string
  phase: Phase
  shell: Shell
}

const F = 'flutter_app/lib/features/'
export const ROUTES: RouteSpec[] = [
  // Auth (public)
  { path: '/splash', source: F + 'splash/presentation/splash_page.dart', phase: 1, shell: 'none' },
  { path: '/login', source: F + 'auth/presentation/login_page.dart', phase: 1, shell: 'none' },
  { path: '/forgot-password', source: F + 'auth/presentation/forgot_password_page.dart', phase: 1, shell: 'none' },
  { path: '/reset-password', source: F + 'auth/presentation/reset_password_page.dart', phase: 1, shell: 'none' },
  { path: '/scan/:token', source: F + 'barcode/presentation/public_item_scan_page.dart', phase: 2, shell: 'none' },
  { path: '/item/:lookupKey', source: F + 'item/presentation/item_history_page.dart', phase: 2, shell: 'none' },

  // Owner shell tabs
  { path: '/home', source: F + 'home/presentation/home_page.dart', phase: 1, shell: 'owner' },
  { path: '/home/activity', source: F + 'home/presentation/home_warehouse_activity_page.dart', phase: 1, shell: 'owner' },
  { path: '/home/breakdown-more', source: F + 'home/presentation/home_breakdown_list_page.dart', phase: 1, shell: 'owner' },
  { path: '/stock', source: F + 'stock/presentation/stock_page.dart', phase: 1, shell: 'owner' },
  { path: '/reports/ai', source: 'new in React (no Dart screen): AI daily/weekly/monthly report', phase: 4, shell: 'owner' },
  { path: '/sales', source: 'new in React (no Dart screen): sales and billing list', phase: 4, shell: 'owner' },
  { path: '/sales/new', source: 'new in React (no Dart screen): new bill', phase: 4, shell: 'owner' },
  { path: '/sales/:id', source: 'new in React (no Dart screen): bill detail', phase: 4, shell: 'owner' },
  { path: '/reports', source: F + 'reports/shell/reports_shell_page.dart', phase: 3, shell: 'owner' },
  { path: '/purchase', source: F + 'purchase/presentation/purchase_home_page.dart', phase: 1, shell: 'owner' },
  { path: '/search', source: F + 'search/presentation/search_page.dart', phase: 1, shell: 'owner' },

  // Purchase
  { path: '/purchase/new', source: F + 'purchase/presentation/purchase_entry_wizard.dart', phase: 1, shell: 'owner' },
  { path: '/purchase/edit/:purchaseId', source: F + 'purchase/presentation/purchase_entry_wizard.dart', phase: 1, shell: 'owner' },
  { path: '/purchase/detail/:purchaseId', source: F + 'purchase/presentation/purchase_detail_page.dart', phase: 1, shell: 'owner' },
  { path: '/purchase/receive/:purchaseId', source: 'web: one-tap Receive', phase: 1, shell: 'owner' },
  { path: '/purchase/scan', source: F + 'purchase (scan into wizard) — see app_router.dart', phase: 2, shell: 'owner' },
  { path: '/purchase/scan-draft', source: F + 'purchase (bill OCR draft) — see app_router.dart', phase: 4, shell: 'owner' },

  // Catalog
  { path: '/catalog', source: F + 'catalog/presentation/catalog_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/taxonomy', source: F + 'catalog/presentation/catalog_taxonomy_hub_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/new-category', source: F + 'catalog/presentation/catalog_add_category_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/category/:categoryId', source: F + 'catalog/presentation/catalog_category_detail_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/category/:categoryId/new-subcategory', source: F + 'catalog/presentation/catalog_add_subcategory_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/category/:categoryId/type/:typeId', source: F + 'catalog/presentation/catalog_type_items_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/category/:categoryId/type/:typeId/add-item', source: F + 'catalog/presentation/catalog_add_item_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/item/create', source: F + 'catalog/presentation/catalog_item_create_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/quick-add', source: F + 'catalog/presentation/batch_item_create_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/quick-add-from-scan', source: F + 'catalog/presentation/barcode_quick_create_page.dart', phase: 2, shell: 'owner' },
  { path: '/catalog/item/:itemId', source: F + 'catalog/presentation/item_detail_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/item/:itemId/edit', source: F + 'catalog/presentation/item_edit_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/item/:itemId/ledger', source: F + 'catalog/presentation (item ledger) — see app_router.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/item/:itemId/purchase-history', source: F + 'catalog/presentation (purchase history) — see app_router.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/item/:itemId/timeline', source: F + 'catalog/presentation/catalog_item_timeline_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/duplicates', source: F + 'catalog/presentation/catalog_duplicates_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/missing-codes', source: F + 'catalog/presentation/catalog_missing_codes_page.dart', phase: 1, shell: 'owner' },
  { path: '/catalog/setup-reorder-levels', source: F + 'catalog/presentation/catalog_setup_reorder_levels_page.dart', phase: 1, shell: 'owner' },
  { path: '/item-analytics/:itemKey', source: F + 'catalog/presentation/item_analytics_redirect_page.dart', phase: 3, shell: 'owner' },

  // Contacts
  { path: '/contacts', source: F + 'contacts/presentation/contacts_page.dart', phase: 1, shell: 'owner' },
  { path: '/contacts/category', source: F + 'contacts/presentation/category_items_page.dart', phase: 1, shell: 'owner' },
  { path: '/contacts/supplier/new', source: F + 'contacts/presentation/supplier_create_wizard_page.dart', phase: 1, shell: 'owner' },
  { path: '/suppliers/quick-create', source: F + 'contacts/presentation/supplier_create_wizard_page.dart', phase: 1, shell: 'owner' },
  { path: '/supplier/:supplierId', source: F + 'contacts/presentation/supplier_detail_page.dart', phase: 1, shell: 'owner' },
  { path: '/supplier/:supplierId/ledger', source: F + 'supplier/presentation/supplier_ledger_page.dart', phase: 1, shell: 'owner' },
  { path: '/supplier/:supplierId/batch-items', source: F + 'catalog/presentation/batch_item_create_page.dart', phase: 1, shell: 'owner' },
  { path: '/brokers/quick-create', source: F + 'contacts/presentation/broker_wizard_page.dart', phase: 1, shell: 'owner' },
  { path: '/broker/:brokerId', source: F + 'contacts/presentation/broker_detail_page.dart', phase: 1, shell: 'owner' },
  { path: '/broker/:brokerId/ledger', source: F + 'broker/presentation/broker_history_page.dart', phase: 1, shell: 'owner' },

  // Stock
  { path: '/stock/:itemId/history', source: F + 'item/presentation/item_history_page.dart', phase: 1, shell: 'owner' },
  { path: '/stock/changes', source: F + 'stock — see app_router.dart', phase: 1, shell: 'owner' },
  { path: '/stock/low-stock', source: F + 'stock/presentation/low_stock_dashboard_page.dart', phase: 1, shell: 'owner' },
  { path: '/stock/reorder', source: F + 'stock/presentation/reorder_list_page.dart', phase: 1, shell: 'owner' },
  { path: '/stock/reorder-suggestions', source: F + 'stock — see app_router.dart', phase: 1, shell: 'owner' },
  { path: '/stock/opening-setup', source: F + 'stock/presentation/opening_stock_setup_page.dart', phase: 1, shell: 'owner' },
  { path: '/stock/staff-purchases', source: F + 'stock/presentation/staff_purchase_logs_page.dart', phase: 1, shell: 'owner' },
  { path: '/stock/today-feed', source: F + 'stock — see app_router.dart', phase: 1, shell: 'owner' },
  { path: '/stock/movement', source: F + 'stock — see app_router.dart', phase: 1, shell: 'owner' },
  { path: '/stock/dead', source: F + 'stock — see app_router.dart', phase: 1, shell: 'owner' },
  { path: '/stock/slow-moving', source: F + 'stock — see app_router.dart', phase: 1, shell: 'owner' },
  { path: '/stock/fast-moving', source: F + 'stock — see app_router.dart', phase: 1, shell: 'owner' },
  { path: '/stock/intelligence/:itemId', source: F + 'stock — see app_router.dart', phase: 1, shell: 'owner' },
  { path: '/stock/missing-barcodes', source: F + 'stock/presentation/stock_missing_labels_page.dart', phase: 2, shell: 'owner' },

  // Barcode
  { path: '/barcode/scan', source: F + 'barcode/presentation/barcode_scan_page.dart', phase: 2, shell: 'owner' },
  { path: '/barcode/scan-history', source: F + 'barcode/presentation/barcode_scan_history_page.dart', phase: 2, shell: 'owner' },
  { path: '/barcode/print/:itemId', source: F + 'barcode/presentation/barcode_print_page.dart', phase: 2, shell: 'owner' },
  { path: '/barcode/bulk-print', source: F + 'barcode/presentation/bulk_barcode_print_page.dart', phase: 2, shell: 'owner' },
  { path: '/barcode/audit-session', source: F + 'barcode/presentation/stock_audit_session_page.dart', phase: 2, shell: 'owner' },
  { path: '/barcode/audit-summary', source: F + 'barcode/presentation/stock_audit_summary_page.dart', phase: 2, shell: 'owner' },

  // Reports
  { path: '/reports/item/:catalogItemId', source: F + 'reports/drill/reports_item_report_page.dart', phase: 3, shell: 'owner' },
  { path: '/reports/purchase/:purchaseId', source: F + 'reports/drill/reports_purchase_report_page.dart', phase: 3, shell: 'owner' },
  { path: '/reports/item-detail', source: F + 'reports/presentation/reports_item_detail_page.dart', phase: 3, shell: 'owner' },

  // Settings, notifications, operations
  { path: '/settings', source: F + 'settings/presentation/settings_page.dart', phase: 1, shell: 'owner' },
  { path: '/settings/users', source: F + 'settings/presentation/user_management_page.dart', phase: 1, shell: 'owner' },
  { path: '/settings/users/:userId', source: F + 'settings/presentation/user_profile_page.dart', phase: 1, shell: 'owner' },
  { path: '/settings/business', source: F + 'settings/presentation/business_profile_page.dart', phase: 1, shell: 'owner' },
  { path: '/settings/help', source: F + 'settings/presentation/help_guide_page.dart', phase: 1, shell: 'owner' },
  { path: '/settings/ai-usage', source: 'new', phase: 4, shell: 'owner' },
  { path: '/settings/app-health', source: 'new', phase: 4, shell: 'owner' },
  { path: '/settings/learning', source: 'new', phase: 4, shell: 'owner' },
  { path: '/settings/about', source: 'new', phase: 4, shell: 'owner' },
  { path: '/settings/owner-dashboard', source: F + 'settings/presentation/owner_command_center_page.dart', phase: 3, shell: 'owner' },
  { path: '/settings/backup', source: F + 'settings/presentation/backup_page.dart', phase: 3, shell: 'owner' },
  { path: '/assistant', source: F + 'assistant/assistant_page.dart', phase: 4, shell: 'owner' },
  { path: '/settings/credentials', source: F + 'settings/presentation/owner_credentials_page.dart', phase: 4, shell: 'owner' },
  { path: '/get-app', source: 'new', phase: 4, shell: 'none' },
  { path: '/connect/allow', source: 'new', phase: 4, shell: 'none' },
  { path: '/settings/connected-ai', source: 'new', phase: 4, shell: 'owner' },
  { path: '/waiting', source: 'new', phase: 4, shell: 'owner' },
  { path: '/notifications', source: F + 'notifications/presentation/notifications_page.dart', phase: 1, shell: 'owner' },
  { path: '/operations/checklist', source: F + 'operations/presentation/staff_checklist_page.dart', phase: 1, shell: 'owner' },
  { path: '/operations/usage', source: F + 'operations/presentation/daily_usage_page.dart', phase: 1, shell: 'owner' },
  { path: '/operations/owner-tasks', source: F + 'operations/presentation/owner_tasks_page.dart', phase: 1, shell: 'owner' },

  // Staff shell
  { path: '/staff/home', source: F + 'staff/presentation/staff_home_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/stock', source: F + 'stock/presentation/stock_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/scan', source: F + 'barcode/presentation/barcode_scan_page.dart', phase: 2, shell: 'staff' },
  { path: '/staff/search', source: F + 'search/presentation/search_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/deliveries', source: F + 'staff/presentation/staff_pending_deliveries_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/tasks', source: F + 'operations/presentation/staff_checklist_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/tasks-board', source: F + 'staff/presentation/staff_tasks_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/items', source: F + 'staff/presentation/staff_item_gallery_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/low-stock', source: F + 'stock/presentation/low_stock_dashboard_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/receive', source: F + 'staff/presentation/staff_receive_shipment_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/receive/:purchaseId', source: F + 'staff/presentation/staff_receive_shipment_page.dart (per purchase)', phase: 1, shell: 'staff' },
  { path: '/staff/stock/changes', source: F + 'stock — see app_router.dart (staff stock changes)', phase: 1, shell: 'staff' },
  { path: '/staff/purchase-history', source: F + 'staff/presentation/staff_purchase_history_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/purchase-history/:purchaseId', source: F + 'staff/presentation/staff_purchase_order_detail_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/activity', source: F + 'staff/presentation/staff_activity_page.dart', phase: 1, shell: 'staff' },
  { path: '/staff/settings', source: F + 'settings/presentation/settings_page.dart', phase: 1, shell: 'staff' },
]

/** Aliases from app_router.dart */
export const ALIASES: Record<string, string> = {
  '/': '/splash',
  '/get-started': '/login',
  '/dashboard': '/home',
  '/history': '/purchase',
  '/entries': '/purchase',
  '/analytics': '/reports',
}
