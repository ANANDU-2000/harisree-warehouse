import { WifiOff } from 'lucide-react'

/** widgets/auth_network_error_banner.dart: inline notice with Retry, not a toast. */
export function AuthNetworkErrorBanner({ onRetry, title = 'Connection problem', detail }: { onRetry: () => void; title?: string; detail?: string }) {
  return (
    <div role="alert" className="mb-3 rounded-[10px] border border-[#fdba74] bg-[#fff7ed] p-2.5 text-[#7c2d12]">
      <div className="flex items-center gap-2">
        <WifiOff size={20} aria-hidden />
        <span className="flex-1 text-base font-semibold">{title}</span>
        <button type="button" onClick={onRetry} className="min-h-12 rounded-md px-3 text-base font-bold hover:bg-black/5">
          Retry
        </button>
      </div>
      {detail && <p className="pl-7 text-base">{detail}</p>}
    </div>
  )
}
