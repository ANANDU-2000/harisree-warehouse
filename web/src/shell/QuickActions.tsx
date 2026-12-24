import { Camera, PackagePlus, QrCode, Receipt, ReceiptText, ScanBarcode, SlidersHorizontal } from '@/ui/icons'
import { useNavigate } from 'react-router'
import { Sheet } from '@/ui'

/** shell_screen.dart _openQuickActions — the Dart five actions plus the AI bill scan, same order. */
const ACTIONS = [
  { label: 'Add purchase', to: '/purchase/new', icon: ReceiptText },
  { label: 'Photo of notebook or bill', to: '/purchase/scan-draft', icon: Camera },
  { label: 'Stock adjustment', to: '/stock', icon: SlidersHorizontal },
  { label: 'Scan barcode', to: '/barcode/scan', icon: ScanBarcode },
  { label: 'Add item', to: '/catalog/quick-add', icon: PackagePlus },
  { label: 'Print labels', to: '/barcode/bulk-print', icon: QrCode },
  { label: 'New sales bill', to: '/sales/new', icon: Receipt },
]

export function QuickActions({ open, onClose }: { open: boolean; onClose: () => void }) {
  const nav = useNavigate()
  return (
    <Sheet open={open} onClose={onClose} title="Quick actions">
      <ul className="flex flex-col gap-1">
        {ACTIONS.map(({ label, to, icon: Icon }) => (
          <li key={to}>
            <button
              type="button"
              onClick={() => {
                onClose()
                nav(to)
              }}
              className="flex min-h-14 w-full items-center gap-3 rounded-md px-3 text-base font-bold text-text hover:bg-bg"
            >
              <Icon className="size-5 text-primary" />
              {label}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  )
}
