/** Port of home/presentation/home_breakdown_list_page.dart (/home/breakdown-more?tab=category|subcategory|supplier|items). */
import { ArrowLeft, Search, X } from '@/ui/icons'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useBusinessId } from '@/auth/session'
import { Skeleton } from '@/ui'
import { BREAKDOWN_LABEL, breakdownTabFromQuery, buildBreakdown, totalsLine } from './breakdown'
import { homeInr } from './homeData'
import { useHomeOverviewRaw } from './useHomeOverview'

const DOTS = ['#0B7A5E', '#4F46E5', '#B45309', '#7C3AED', '#0EA5E9', '#DB2777', '#CA8A04', '#16A34A']

export default function HomeBreakdownPage() {
  const bid = useBusinessId()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const tab = breakdownTabFromQuery(params.get('tab'))
  const overview = useHomeOverviewRaw(bid)
  const [text, setText] = useState('')
  const [applied, setApplied] = useState('')
  useEffect(() => { const t = setTimeout(() => setApplied(text), 300); return () => clearTimeout(t) }, [text])
  const back = () => (window.history.length > 1 ? void navigate(-1) : void navigate('/home'))
  const data = overview.data ? buildBreakdown(overview.data, tab, applied) : null
  const searchable = tab !== 'category'

  return (
    <div className="mx-auto flex w-full max-w-[900px] flex-col gap-3" data-testid="home-breakdown">
      <header className="flex items-center gap-2">
        <button type="button" aria-label="Back" onClick={back} className="grid size-11 place-items-center rounded-full hover:bg-surface2"><ArrowLeft className="size-6" /></button>
        <h1 className="flex-1 text-xl font-extrabold text-text">{`All — ${BREAKDOWN_LABEL[tab]}`}</h1>
      </header>
      {!data ? (
        <div className="grid place-items-center py-16">{overview.isError ? <p className="text-muted">Could not load — check connection and retry.</p> : <div className="flex w-full flex-col gap-2"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>}</div>
      ) : (
        <>
          {searchable && (
            <label className="flex h-12 items-center gap-2 rounded-lg border-2 border-border bg-surface px-3">
              <Search className="size-[22px] text-muted" />
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search title or quantity…" className="min-w-0 flex-1 bg-transparent text-base text-text outline-none" />
              {text && <button type="button" aria-label="Clear search" onClick={() => { setText(''); setApplied('') }} className="-mr-2 grid size-11 shrink-0 place-items-center"><X className="size-5 text-muted" /></button>}
            </label>
          )}
          {/* _totalHeader (hidden while searching, CollapsibleSearchChrome) */}
          {!(searchable && text.trim()) && (
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border-2 border-border bg-card px-4 py-3" data-testid="breakdown-total">
              <span className="font-bold text-body">Total:</span>
              <span className="text-xl font-black text-text">{homeInr(data.totalPurchase)}</span>
              <span className="min-w-0 flex-1 text-right font-bold text-body">{totalsLine(data.totals)}</span>
            </div>
          )}
          <div className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border-2 border-border bg-card">
            {data.rows.map((r, i) => (
              <button key={r.key} type="button" data-testid="breakdown-row" disabled={!r.target} onClick={() => r.target && void navigate(r.target)}
                className="flex flex-col gap-0.5 px-4 py-3 text-left hover:bg-surface2 disabled:cursor-default">
                <span className="flex items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: DOTS[i % DOTS.length] }} />
                  <span className="min-w-0 flex-1 truncate font-extrabold text-text">{r.title}</span>
                  <span className="font-extrabold text-text">{homeInr(r.amount)}</span>
                </span>
                <span className="truncate pl-[18px] text-sm text-body"><b className="text-text">{r.qtyLine}</b>{r.tail && ` · ${r.tail}`}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
