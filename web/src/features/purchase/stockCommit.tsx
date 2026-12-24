/**
 * Port of core/purchase/purchase_stock_commit_flow.dart + features/catalog/.../quick_catalog_unit_setup_sheet.dart.
 * When goods are received and an item has no stock unit, ask for the unit and carry on.
 */
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { create } from 'zustand'
import { api, ApiError, bizPath } from '@/api/client'
import { Button, Input, Sheet } from '@/ui'
import { toast } from '@/ui/Toast'
import {
  findPurchaseStockCommitIssues, issueDetail, issueHeadline, issuesFromUnitSetupItemNames, parseKgPerBagFromName,
  suggestCatalogUnitForIssue, type CommitIssue,
} from './domain/stockCommitPreflight'
import type { TradePurchase } from './domain/tradePurchase'

type Row = Record<string, unknown>

async function listCatalogItems(bid: string): Promise<Row[]> {
  const out: Row[] = []
  for (let page = 1; page <= 50; page++) {
    const chunk = await api<Row[]>(bizPath(bid, '/catalog-items'), { query: { page, per_page: 500 } })
    if (!Array.isArray(chunk) || !chunk.length) break
    out.push(...chunk)
    if (chunk.length < 500) break
  }
  return out
}
const getCatalogItem = (bid: string, id: string) => api<Row>(bizPath(bid, `/catalog-items/${id}`))

async function catalogRows(qc: QueryClient, bid: string): Promise<Row[]> {
  try {
    return await qc.fetchQuery({ queryKey: ['catalog-items', bid, 'all'], queryFn: () => listCatalogItems(bid), staleTime: 60_000 })
  } catch {
    return qc.getQueryData<Row[]>(['catalog-items', bid, 'all']) ?? []
  }
}

/** hydrateCatalogRowsForCommitPreflight: always re-read rows linked on the purchase. */
async function hydrate(bid: string, p: TradePurchase, rows: Row[]): Promise<Row[]> {
  const ids = new Set(p.lines.map((l) => l.catalogItemId?.trim()).filter((x): x is string => !!x))
  if (!ids.size) return rows
  const listById = new Map(rows.map((r) => [String(r.id ?? ''), r]))
  const fresh = new Map<string, Row>()
  for (const cid of ids) {
    try { fresh.set(cid, await getCatalogItem(bid, cid)) } catch { const f = listById.get(cid); if (f) fresh.set(cid, f) }
  }
  if (!fresh.size) return rows
  return [...rows.filter((r) => !ids.has(String(r.id ?? ''))), ...fresh.values()]
}

/* ---------- dialog host (imperative, like confirm()) ---------- */
type DialogReq =
  | { kind: 'blocked'; purchase: TradePurchase; issues: CommitIssue[]; resolve: (a: 'close' | 'edit' | 'setup' | 'catalog') => void }
  | { kind: 'unit'; bid: string; issue: CommitIssue; row: Row | null; resolve: (saved: boolean) => void }
const useDialogs = create<{ req: DialogReq | null; set: (r: DialogReq | null) => void }>((set) => ({ req: null, set: (req) => set({ req }) }))
const ask = <T,>(make: (resolve: (v: T) => void) => DialogReq) => new Promise<T>((resolve) => useDialogs.getState().set(make(resolve)))

async function resolveUnitSetup(qc: QueryClient, bid: string, issues: CommitIssue[]): Promise<boolean> {
  let rows = await catalogRows(qc, bid)
  let fixed = false
  for (const issue of issues) {
    if (issue.kind === 'missingCatalogLink') continue
    const cid = issue.catalogItemId?.trim()
    let row: Row | null = rows.find((r) => String(r.id) === cid) ?? null
    if (!row && cid) { try { row = await getCatalogItem(bid, cid) } catch { row = null } }
    const saved = await ask<boolean>((resolve) => ({ kind: 'unit', bid, issue, row, resolve }))
    if (saved) {
      fixed = true
      if (cid) { try { const f = await getCatalogItem(bid, cid); rows = [...rows.filter((r) => String(r.id) !== cid), f] } catch { rows = await catalogRows(qc, bid) } }
    }
  }
  return fixed
}

export interface CommitCtx { qc: QueryClient; bid: string; navigate: (to: string) => void }

async function showBlocked(ctx: CommitCtx, p: TradePurchase, issues: CommitIssue[]) {
  if (!issues.length) return
  const a = await ask<'close' | 'edit' | 'setup' | 'catalog'>((resolve) => ({ kind: 'blocked', purchase: p, issues, resolve }))
  if (a === 'edit') ctx.navigate(`/purchase/edit/${p.id}`)
  else if (a === 'setup') await resolveUnitSetup(ctx.qc, ctx.bid, issues)
  else if (a === 'catalog') {
    const cid = issues.map((i) => i.catalogItemId?.trim()).find(Boolean)
    if (cid) ctx.navigate(`/catalog/item/${cid}/edit`)
  }
}

/** Posts the receipt. When an item has no stock unit yet, asks for it and posts again. null = the person left without fixing it. */
export async function receiveWithUnitSetup(ctx: CommitCtx, p: TradePurchase, post: () => Promise<Row>): Promise<Row | null> {
  try {
    return await post()
  } catch (e) {
    const d = e instanceof ApiError ? (e.detail as Row | undefined) : undefined
    if (!(e instanceof ApiError) || e.status !== 400 || !d || typeof d !== 'object' || d.code !== 'UNIT_SETUP_REQUIRED') throw e
    const rows = await hydrate(ctx.bid, p, await catalogRows(ctx.qc, ctx.bid))
    const named = Array.isArray(d.items_needing_setup) ? issuesFromUnitSetupItemNames(p, d.items_needing_setup, rows) : []
    const issues = named.length ? named : findPurchaseStockCommitIssues(p, rows)
    if (!issues.length) throw e
    if (!(await resolveUnitSetup(ctx.qc, ctx.bid, issues))) { await showBlocked(ctx, p, issues); return null }
    return await post()
  }
}

export function useCommitCtx(bid: string): CommitCtx {
  const qc = useQueryClient()
  const navigate = useNavigate()
  return { qc, bid, navigate: (to) => void navigate(to) }
}

/* ---------- UI ---------- */
const UNITS = ['kg', 'bag', 'box', 'tin', 'piece'] as const
const parseOptionalKgPerBag = (t: string) => { const v = Number(t.trim()); return t.trim() && Number.isFinite(v) && v > 0 ? v : null }

function UnitSetupSheet({ req, done }: { req: Extract<DialogReq, { kind: 'unit' }>; done: (saved: boolean) => void }) {
  const qc = useQueryClient()
  const [unit, setUnit] = useState(() => suggestCatalogUnitForIssue(req.issue, req.row))
  const [kg, setKg] = useState(() => {
    const ur = req.row?.unit_resolution
    // Dart operator precedence: (default_kg_per_bag ?? unit_resolution is Map) ? ur.kg_per_bag : null
    const kpb = (req.row?.default_kg_per_bag ?? (ur && typeof ur === 'object')) ? (ur as Row | undefined)?.kg_per_bag : null
    if (kpb !== null && kpb !== undefined) return String(kpb)
    const parsed = parseKgPerBagFromName(req.issue.itemName)
    return parsed !== null && suggestCatalogUnitForIssue(req.issue, req.row) === 'bag' ? String(parsed) : ''
  })
  const [kgError, setKgError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const save = async () => {
    const cid = req.issue.catalogItemId?.trim()
    if (!cid) return toast.error('Link this line to a catalog item first.')
    const kgParsed = unit === 'bag' ? parseOptionalKgPerBag(kg) : null
    if (unit === 'bag' && !kgParsed) return setKgError('Kg per bag is required when unit is bag')
    setKgError(null)
    setSaving(true)
    try {
      const body: Row = { default_unit: unit }
      if (unit === 'bag' && kgParsed) body.default_kg_per_bag = kgParsed
      if (unit === 'box') body.default_items_per_box = 1.0
      await api(bizPath(req.bid, `/catalog-items/${cid}`), { method: 'PATCH', body })
      await qc.invalidateQueries({ queryKey: ['catalog-items', req.bid] })
      done(true)
    } catch (e) {
      toast.error(e instanceof ApiError ? String(e.message || 'Could not save unit. Try again.') : 'Could not save unit. Try again.')
      setSaving(false)
    }
  }
  return (
    <Sheet open onClose={() => !saving && done(false)} title="Set stock unit" size="full"
      footer={
        <div className="flex flex-col gap-2">
          <Button block loading={saving} onClick={() => void save()}>Save &amp; continue</Button>
          <Button block variant="ghost" disabled={saving} onClick={() => done(false)}>Cancel</Button>
        </div>
      }>
      <p className="font-bold text-text">{req.issue.itemName}</p>
      <p className="mt-1 text-sm text-muted">{issueDetail(req.issue)}</p>
      <p className="mt-4 mb-2 font-bold">Stock tracked in</p>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Stock tracked in">
        {UNITS.map((u) => (
          <button key={u} type="button" role="radio" aria-checked={unit === u} disabled={saving}
            onClick={() => { setUnit(u); setKgError(null) }}
            className={unit === u ? 'min-h-12 rounded-full border-2 border-primary bg-primary-soft px-4 font-bold text-primary' : 'min-h-12 rounded-full border-2 border-border px-4 font-bold'}>
            {u}
          </button>
        ))}
      </div>
      {unit === 'bag' && (
        <div className="mt-3">
          <Input label="Kg per bag *" inputMode="decimal" value={kg} error={kgError ?? undefined}
            onChange={(e) => { setKg(e.target.value.replace(/[^\d.]/g, '')); setKgError(null) }} />
          {!parseOptionalKgPerBag(kg) && <p className="mt-2 text-sm text-muted">Used when you pick this item on a purchase. Optional: set kg/bag above.</p>}
        </div>
      )}
    </Sheet>
  )
}

function BlockedDialog({ req, done }: { req: Extract<DialogReq, { kind: 'blocked' }>; done: (a: 'close' | 'edit' | 'setup' | 'catalog') => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal() }, [])
  const hasUnitSetup = req.issues.some((i) => i.kind === 'needsUnitSetup')
  const firstCatalogId = req.issues.map((i) => i.catalogItemId?.trim()).find(Boolean)
  const finish = (a: 'close' | 'edit' | 'setup' | 'catalog') => { ref.current?.close(); done(a) }
  return (
    <dialog ref={ref} onCancel={() => finish('close')} aria-label="Set the stock unit first" className="m-auto w-[min(480px,92vw)] rounded-lg bg-card p-0 backdrop:bg-black/40">
      <div className="flex max-h-[80dvh] flex-col gap-3 p-5">
        <h2 className="text-lg font-semibold">Set the stock unit first</h2>
        <div className="overflow-y-auto">
          <p>These items need a stock unit before the goods can go into stock.</p>
          {req.issues.map((i) => (
            <div key={i.lineId} className="mt-3">
              <p className="font-extrabold">{issueHeadline(i)}</p>
              <p className="text-base text-muted">{issueDetail(i)}</p>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" small onClick={() => finish('close')}>Close</Button>
          <Button variant="ghost" small onClick={() => finish('edit')}>Edit purchase</Button>
          {hasUnitSetup ? (
            <Button small onClick={() => finish('setup')}>Set up units</Button>
          ) : firstCatalogId ? (
            <Button small onClick={() => finish('catalog')}>Edit catalog item</Button>
          ) : null}
        </div>
      </div>
    </dialog>
  )
}

/** Mount once in the app shell so list, detail and home can commit. */
export function StockCommitHost() {
  const { req, set } = useDialogs()
  if (!req) return null
  if (req.kind === 'unit') return <UnitSetupSheet key={req.issue.lineId} req={req} done={(v) => { set(null); req.resolve(v) }} />
  return <BlockedDialog req={req} done={(a) => { set(null); req.resolve(a) }} />
}
