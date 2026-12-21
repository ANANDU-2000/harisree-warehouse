/** Compact Recharts bars for the reports overview. Phone <=160px, desktop <=220px, thin bars, tap for tooltip. */
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatMoney } from '@/ui'

export type Datum = { label: string; value: number }
const compact = (v: number) => (v >= 1e7 ? `${(v / 1e7).toFixed(1)}Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : String(Math.round(v)))

export function BarCard({ title, data, testId }: { title: string; data: Datum[]; testId: string }) {
  if (!data.length) return null
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-border bg-card p-2.5" data-testid={testId}>
      <p className="mb-1 text-[13px] font-semibold text-text">{title}</p>
      <div className="h-[150px] w-full min-w-0 md:h-[210px]" role="img" aria-label={title}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barCategoryGap="30%" margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <XAxis dataKey="label" tick={{ fontSize: 9 }} tickLine={false} axisLine={false} interval="preserveStartEnd" tickFormatter={(v: string) => (v.length > 7 ? `${v.slice(0, 6)}…` : v)} />
            <YAxis tick={{ fontSize: 9 }} tickLine={false} axisLine={false} width={30} tickFormatter={compact} />
            <Tooltip cursor={false} formatter={(v) => formatMoney(Number(v))} contentStyle={{ fontSize: 12, padding: '4px 8px' }} />
            <Bar dataKey="value" fill="var(--color-primary)" maxBarSize={14} radius={[3, 3, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
