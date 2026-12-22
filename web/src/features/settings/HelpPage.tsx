/** /settings/help: a short, phone-friendly guide to the app. */
import { ChevronDown } from '@/ui/icons'
import { type ReactNode } from 'react'
import { BackBtn } from '@/features/contacts/BackBtn'
import { PageHeader } from '@/ui'

const SECTIONS: { title: string; body: ReactNode }[] = [
  { title: 'Ask the Harisree Assistant', body: (
    <ul className="list-disc space-y-1.5 pl-5">
      <li>Open <b>More → Assistant</b> or tap the robot button. Type or tap the mic and speak in English or Malayalam.</li>
      <li>Try: “add 20 pieces of Aashirvaad Atta 1kg”, “low stock items”, “sell 2 Atta 1kg to Ravi”, “this week’s report”.</li>
      <li>Anything that changes stock, purchases or sales is shown as a card first. Nothing is saved until you tap <b>Confirm</b>.</li>
      <li>Tap the camera to scan a bill photo and turn it into a purchase draft.</li>
    </ul>) },
  { title: 'Stock', body: (
    <ul className="list-disc space-y-1.5 pl-5">
      <li><b>Stock</b> shows every item with its current quantity. Search by name or code.</li>
      <li>Set a <b>reorder level</b> on an item to get a low-stock alert when it falls to that level.</li>
      <li>Use <b>Physical count</b> to correct the shelf quantity. The difference is saved as a stock movement.</li>
    </ul>) },
  { title: 'Purchases', body: (
    <ul className="list-disc space-y-1.5 pl-5">
      <li>Tap <b>+ → New purchase</b>, choose the supplier, add items with quantity and rate, then save.</li>
      <li>Saving a purchase adds the quantity to stock. Open a purchase from <b>Purchases</b> to see its detail or print the order.</li>
    </ul>) },
  { title: 'Sales and billing', body: (
    <ul className="list-disc space-y-1.5 pl-5">
      <li>Open <b>More → Sales → New bill</b>, pick items and quantities, add a customer and any payment, then save.</li>
      <li>Saving a bill reduces stock. An unpaid balance stays as “To collect” until you record a payment.</li>
      <li>A bill can be voided by an owner, admin or manager, which puts the stock back.</li>
    </ul>) },
  { title: 'Catalog and contacts', body: (
    <ul className="list-disc space-y-1.5 pl-5">
      <li><b>Catalog</b> holds categories, subcategories and items. Open a category, then a subcategory, to add or edit items.</li>
      <li><b>Contacts</b> lists suppliers and brokers. Tap the phone icon to call, or the ⋮ menu to edit.</li>
    </ul>) },
  { title: 'Reports and alerts', body: (
    <ul className="list-disc space-y-1.5 pl-5">
      <li><b>AI report</b> gives a daily, weekly or monthly summary of purchases, sales, stock and what to reorder.</li>
      <li>Turn on <b>Phone alerts</b> in Settings → Notifications to get low-stock and delivery alerts even when the app is closed.</li>
      <li>Install the app from your browser menu (“Add to Home screen”) for the best phone experience.</li>
    </ul>) },
  { title: 'Something not working?', body: (
    <ul className="list-disc space-y-1.5 pl-5">
      <li>Go to <b>Settings → Troubleshooting → Refresh all stats</b> to reload the numbers from the server.</li>
      <li>If you are signed out unexpectedly, sign in again. Your data is saved on the server.</li>
      <li>Some actions need permission. Ask the workspace owner if a button is missing.</li>
    </ul>) },
]

export default function HelpPage() {
  return (
    <div data-testid="help-page" className="mx-auto max-w-3xl pb-8">
      <PageHeader title="Help & guide" back={<BackBtn to="/settings" />} />
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
        {SECTIONS.map((s, i) => (
          <details key={s.title} open={i === 0} className="group">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 text-[15px] font-semibold text-text hover:bg-surface2 [&::-webkit-details-marker]:hidden">
              {s.title}<ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" />
            </summary>
            <div className="px-4 pb-4 text-[15px] leading-6 text-body">{s.body}</div>
          </details>
        ))}
      </div>
    </div>
  )
}
