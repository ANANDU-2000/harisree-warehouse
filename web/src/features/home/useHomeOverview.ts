import { useQuery } from '@tanstack/react-query'
import { homeApiRange, homeOverview, useHomePeriod } from './homeData'

type Obj = Record<string, unknown>
export const homeOverviewKey = (bid: string, from: string, to: string) => ['home', bid, 'overview', from, to] as const

/** One cached GET /reports/home-overview?compact&shell_bundle per period; dashboard and breakdown share it. */
export function useHomeOverviewRaw(bid: string, opts: { poll?: boolean } = {}) {
  const { period, custom } = useHomePeriod()
  const { from, to } = homeApiRange(period, custom)
  return useQuery<Obj>({
    queryKey: homeOverviewKey(bid, from, to),
    queryFn: ({ signal }) => homeOverview(bid, from, to, signal),
    enabled: !!bid, staleTime: 30_000, placeholderData: (prev) => prev,
    refetchInterval: opts.poll ? 60_000 : false, refetchIntervalInBackground: false,
  })
}
