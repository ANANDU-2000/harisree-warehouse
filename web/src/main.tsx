import { QueryClientProvider } from '@tanstack/react-query'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { queryClient } from '@/app/queryClient'
import { router } from '@/app/router'
import { useSession } from '@/auth/session'
import { flushCounts, readQueue } from '@/features/stock/offlineCounts'
import { keepUpToDate } from '@/lib/appUpdate'
import { watchFaults } from '@/lib/faults'
import { ConfirmHost, ToastHost } from '@/ui'
import './styles.css'

const StockCommitHost = lazy(() => import('@/features/purchase/stockCommit').then((m) => ({ default: m.StockCommitHost })))

keepUpToDate()
watchFaults(() => useSession.getState().business?.id)
void useSession.getState().restore()

// Counts saved while offline replay on start-up, when the network returns, and every 15 s until they are through (weak Wi-Fi can fail the first try).
const syncCounts = () => { void flushCounts().then((n) => { if (n > 0) void queryClient.invalidateQueries({ queryKey: ['stock'] }) }) }
window.addEventListener('online', syncCounts)
setTimeout(syncCounts, 3000)
setInterval(() => { if (navigator.onLine && readQueue().length > 0) syncCounts() }, 15_000)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <ToastHost />
      <ConfirmHost />
      <Suspense fallback={null}>
        <StockCommitHost />
      </Suspense>
    </QueryClientProvider>
  </StrictMode>,
)
