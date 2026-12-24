/** Spend over time as thin columns, or a price as a line. One series, one colour; touch or hover shows the exact figure. */
import { Bar, BarChart, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatMoney, formatQty } from '@/ui'

const short = (v: number) => (v >= 1e7 ? `${+(v / 1e7).toFixed(1)}Cr` : v >= 1e5 ? `${+(v / 1e5).toFixed(1)}L` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}k` : String(Math.round(v)))

export default function TrendChart({ points, money, line, title }: { points: { label: string; value: number }[]; money: boolean; line: boolean; title: string }) {
  const last = points[points.length - 1]!
  const best = points.reduce((a, b) => (b.value > a.value ? b : a))
  const fmt = (v: number) => (money ? formatMoney(v) : formatQty(v))
  const axes = [
    <XAxis key="x" dataKey="label" tick={{ fontSize: 12, fill: 'var(--color-muted)' }} tickLine={false} axisLine={{ stroke: 'var(--color-border)' }} interval="preserveStartEnd" minTickGap={28} />,
    <YAxis key="y" tick={{ fontSize: 12, fill: 'var(--color-muted)' }} tickLine={false} axisLine={false} width={40} tickCount={3} tickFormatter={short} domain={line ? ['auto', 'auto'] : [0, 'auto']} />,
    <Tooltip key="t" cursor={line ? { stroke: 'var(--color-border-strong)' } : { fill: 'var(--color-surface2)' }} formatter={(v) => [fmt(Number(v)), '']} separator="" contentStyle={{ fontSize: 14, borderRadius: 10, border: '1px solid var(--color-border)', padding: '6px 10px' }} />,
  ]
  const label = `${title}. Highest ${fmt(best.value)} on ${best.label}. Latest ${fmt(last.value)} on ${last.label}.`
  return (
    <div className="h-36 w-full min-w-0" role="img" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        {line ? (
          <LineChart data={points} margin={{ top: 8, right: 10, left: 0, bottom: 0 }} accessibilityLayer={false}>{axes}<Line type="monotone" dataKey="value" stroke="var(--color-primary)" strokeWidth={2} dot={{ r: 4, fill: 'var(--color-primary)', stroke: 'var(--color-card)', strokeWidth: 2 }} isAnimationActive={false} /></LineChart>
        ) : (
          <BarChart data={points} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="22%" accessibilityLayer={false}>{axes}<Bar dataKey="value" fill="var(--color-primary)" maxBarSize={18} radius={[4, 4, 0, 0]} isAnimationActive={false} /></BarChart>
        )}
      </ResponsiveContainer>
    </div>
  )
}
