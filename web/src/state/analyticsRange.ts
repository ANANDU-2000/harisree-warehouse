/** Port of analyticsDateRangeProvider (core/providers/analytics_kpi_provider.dart): shared by Purchases, Reports and Home. */
import { create } from 'zustand'

export interface DateRange { from: Date; to: Date }
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
export const defaultAnalyticsRange = (): DateRange => {
  const today = startOfDay(new Date())
  return { from: addDays(today, -29), to: today }
}
export const useAnalyticsRange = create<{ range: DateRange; setRange: (r: DateRange) => void }>((set) => ({
  range: defaultAnalyticsRange(),
  setRange: (range) => set({ range }),
}))
/** yyyy-MM-dd in local time (API purchase_from / purchase_to). */
export const toApiDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
