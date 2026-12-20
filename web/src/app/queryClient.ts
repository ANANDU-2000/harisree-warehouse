import { QueryClient } from '@tanstack/react-query'
import { ApiError, onBusinessWrite } from '@/api/client'

/** One shared cache: identical requests dedupe; writes invalidate by key. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: 'always',
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
    // 'always': offline fetches fail at once so the user sees an error; the default would leave Save spinning until the network returns.
    mutations: { retry: false, networkMode: 'always' },
  },
})

// One write anywhere (purchase delete/commit/pay, stock edit, catalog change...) refreshes every cached screen shortly after,
// so Home, Stock, Reports and Contacts never show numbers from before the change.
let syncTimer: ReturnType<typeof setTimeout> | undefined
onBusinessWrite(() => {
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => void queryClient.invalidateQueries(), 300)
})
