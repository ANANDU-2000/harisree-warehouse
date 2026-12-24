/** Parts of one whole: at most five and Others. Every part is written out beside the ring, so colour is never the only clue. */
import { Pie, PieChart, Tooltip } from 'recharts'

// Checked for colour-blind readers in this order; Others is always grey.
const FILLS = ['#0077c8', '#d95a1e', '#12936a', '#d99a00', '#8a4fc4']
const OTHERS = '#8e9096'

export function sharesOf(items: { label: string; value: number }[], total: number) {
  const top = [...items].filter((i) => i.value > 0).sort((a, b) => b.value - a.value).slice(0, 5)
  const rest = Math.round((total - top.reduce((n, i) => n + i.value, 0)) * 100) / 100
  const all = rest > total * 0.0005 ? [...top, { label: 'Others', value: rest }] : top
  return all.map((x, i) => ({ label: x.label, value: x.value, share: total > 0 ? Math.round((x.value / total) * 100) : 0, fill: x.label === 'Others' && i === all.length - 1 && rest > 0 ? OTHERS : FILLS[i]! }))
}

export default function SharePie({ items, total, title, show }: { items: { label: string; value: number }[]; total: number; title: string; show: (v: number) => string }) {
  const parts = sharesOf(items, total)
  return (
    <div className="flex items-center gap-3">
      <div role="img" aria-label={`${title}. ${parts.map((p) => `${p.label} ${p.share}%`).join(', ')}`} className="shrink-0">
        <PieChart width={116} height={116} accessibilityLayer={false}>
          <Pie data={parts} dataKey="value" nameKey="label" innerRadius={30} outerRadius={56} startAngle={90} endAngle={-270} stroke="var(--color-card)" strokeWidth={2} isAnimationActive={false} />
          <Tooltip formatter={(v) => [show(Number(v)), '']} separator="" contentStyle={{ fontSize: 14, borderRadius: 10, border: '1px solid var(--color-border)', padding: '6px 10px' }} />
        </PieChart>
      </div>
      <ul className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1">{parts.map((p) => (
        <li key={p.label} className="flex items-center gap-2 text-[14px] leading-5 text-text">
          <span className="size-3 shrink-0 rounded-sm" style={{ background: p.fill }} aria-hidden />
          <span className="min-w-0 flex-1 truncate">{p.label}</span>
          <span className="shrink-0 text-[13px] text-muted">{show(p.value)}</span>
          <b className="w-9 shrink-0 text-right font-semibold">{p.share}%</b>
        </li>
      ))}</ul>
    </div>
  )
}
