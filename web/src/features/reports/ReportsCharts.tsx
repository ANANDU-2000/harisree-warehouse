/** Recharts bars for the reports overview (port of reports_overview_chart_section.dart: daily spend + top items/suppliers). */
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatMoney } from '@/ui'

export type Datum = { label: string; value: number }
const compact = (v: number) => (v >= 1e7 ? `${(v / 1e7).toFixed(1)}Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(1)}L` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : String(Math.round(v)))

export function BarCard({ title, data, testId }: { title: string; data: Datum[]; testId: string }) {
  if (!data.length) return null
  return (
    <div className="rounded-xl border border-border bg-card p-3" data-testid={testId}>
      <p className="mb-2 font-extrabold">{title}</p>
      <div className="h-56 w-full" role="img" aria-label={title}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" tickFormatter={(v: string) => (v.length > 9 ? `${v.slice(0, 8)}…` : v)} />
            <YAxis tick={{ fontSize: 11 }} width={44} tickFormatter={compact} />
            <Tooltip formatter={(v) => formatMoney(Number(v))} />
            <Bar dataKey="value" fill="#0b7a5c" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
