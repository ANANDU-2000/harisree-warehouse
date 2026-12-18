/**
 * Port of core/purchase/purchase_stock_commit_flow.dart + features/catalog/.../quick_catalog_unit_setup_sheet.dart.
 * Owner commit: preflight → POST commit-stock → on 400 UNIT_SETUP_REQUIRED open unit sheets / blocked dialog.
 */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { create } from 'zustand'
import { api, ApiError, bizPath } from '@/api/client'
import { apiDetailString, friendlyApiError } from '@/lib/friendlyApiError'
import { Button, confirm, Input, Sheet } from '@/ui'
import { toast } from '@/ui/Toast'
import {
  findPurchaseStockCommitIssues, issueDetail, issueHeadline, issuesFromUnitSetupItemNames, parseKgPerBagFromName,
  suggestCatalogUnitForIssue, type CommitIssue,
} from './domain/stockCommitPreflight'
import { deliveryOf, deliveryReadyForOwnerCommit, type TradePurchase } from './domain/tradePurchase'
import { invalidatePurchases } from './queries'

type Row = Record<string, unknown>
const inFlight = new Set<string>()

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

async function loadIssues(qc: QueryClient, bid: string, p: TradePurchase) {
  return findPurchaseStockCommitIssues(p, await hydrate(bid, p, await catalogRows(qc, bid)))
}

function issuesFrom400(qc: QueryClient, bid: string, p: TradePurchase, e: ApiError): CommitIssue[] {
  const rows = qc.getQueryData<Row[]>(['catalog-items', bid, 'all']) ?? []
  const d = e.detail as Row | undefined
  if (d && typeof d === 'object' && d.code === 'UNIT_SETUP_REQUIRED' && Array.isArray(d.items_needing_setup) && d.items_needing_setup.length) {
    const fromApi = issuesFromUnitSetupItemNames(p, d.items_needing_setup, rows)
    if (fromApi.length) return fromApi
  }
  return findPurchaseStockCommitIssues(p, rows)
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

export interface CommitCtx { qc: QueryClient; bid: string; navigate: (to: string) => void; onPurchase?: (body: Row) => void }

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

/** _applyCommitStockResponse message (detail) */
function detailCommitMessage(p: TradePurchase, body: Row): string {
  const ups = Array.isArray(body.stock_updates) ? (body.stock_updates as unknown[]) : null
  const isRow = (r: unknown): r is Row => !!r && typeof r === 'object'
  const applied = ups ? ups.filter((r) => isRow(r) && r.needs_unit_setup !== true).length : Number(body.stock_updates_count ?? 0)
  const needsSetup = ups ? ups.filter((r) => isRow(r) && r.needs_unit_setup === true).length : 0
  const n = applied > 0 ? applied : p.lines.length
  let m = n === 1 ? 'Stock added to warehouse · 1 item' : `Stock added to warehouse · ${n} items`
  if (needsSetup > 0) m = `${m} · ${needsSetup} item${needsSetup === 1 ? '' : 's'} need unit setup in catalog`
  return m
}

async function performCommit(ctx: CommitCtx, p: TradePurchase, detail = false) {
  const body = await api<Row>(bizPath(ctx.bid, `/trade-purchases/${p.id}/commit-stock`), { method: 'POST' })
  if (detail) ctx.onPurchase?.(body)
  await Promise.all([
    invalidatePurchases(ctx.qc, ctx.bid),
    ctx.qc.invalidateQueries({ queryKey: ['stock', ctx.bid] }),
    ctx.qc.invalidateQueries({ queryKey: ['notifications', ctx.bid] }),
  ])
  toast.success(detail ? detailCommitMessage(p, body) : 'Stock added to warehouse')
}

async function retryAfter400(ctx: CommitCtx, p: TradePurchase, e: unknown, alwaysLoad: boolean) {
  if (!(e instanceof ApiError) || e.status !== 400) return
  let retry = issuesFrom400(ctx.qc, ctx.bid, p, e)
  if (!retry.length) {
    const detail = (apiDetailString(e) ?? '').toLowerCase()
    if (alwaysLoad || detail.includes('no stock was added') || detail.includes('unit setup')) retry = await loadIssues(ctx.qc, ctx.bid, p)
  }
  if (!retry.length) return
  const fixed = await resolveUnitSetup(ctx.qc, ctx.bid, retry)
  if (!fixed) return showBlocked(ctx, p, retry)
  const after = await loadIssues(ctx.qc, ctx.bid, p)
  if (after.length) return showBlocked(ctx, p, after)
  try { await performCommit(ctx, p, alwaysLoad) } catch (err) { toast.error(friendlyApiError(err)) }
}

/** commitPurchaseStockFromList */
export async function commitPurchaseStockFromList(ctx: CommitCtx, p: TradePurchase) {
  if (!deliveryReadyForOwnerCommit(deliveryOf(p)) || inFlight.has(p.id)) return
  let issues = await loadIssues(ctx.qc, ctx.bid, p)
  if (issues.length) {
    toast.error('Unit setup needed before stock can be added.')
    if (await resolveUnitSetup(ctx.qc, ctx.bid, issues)) issues = await loadIssues(ctx.qc, ctx.bid, p)
    if (issues.length) return showBlocked(ctx, p, issues)
  }
  inFlight.add(p.id)
  try {
    await performCommit(ctx, p)
  } catch (e) {
    toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Could not commit to stock. Try again.')
    await retryAfter400(ctx, p, e, false)
  } finally {
    inFlight.delete(p.id)
  }
}

/** commitPurchaseStockAfterConfirm (purchase detail) */
export async function commitPurchaseStockAfterConfirm(ctx: CommitCtx, p: TradePurchase) {
  if (inFlight.has(p.id)) return
  inFlight.add(p.id)
  try {
    await performCommit(ctx, p, true)
  } catch (e) {
    toast.error(e instanceof ApiError ? friendlyApiError(e) : 'Could not commit to stock. Try again.')
    await retryAfter400(ctx, p, e, true)
  } finally {
    inFlight.delete(p.id)
  }
}

/** catalogItemsListProvider — the detail page watches it for preflight. */
export function useCatalogForCommit(bid: string) {
  return useQuery({ queryKey: ['catalog-items', bid, 'all'], queryFn: () => listCatalogItems(bid), enabled: !!bid, staleTime: 60_000 })
}

/** _stockCommitSetupBanner tap: unit sheets, else the blocked dialog. */
export async function resolveOrShowBlocked(ctx: CommitCtx, p: TradePurchase, issues: CommitIssue[]) {
  if (await resolveUnitSetup(ctx.qc, ctx.bid, issues)) return
  await showBlocked(ctx, p, issues)
}

/** PurchaseDetailBody._commitStock: preflight → confirm → commit. */
export async function commitPurchaseStockFromDetail(ctx: CommitCtx, p: TradePurchase) {
  if (inFlight.has(p.id)) return
  let issues = await loadIssues(ctx.qc, ctx.bid, p)
  if (issues.length) {
    const fixed = await resolveUnitSetup(ctx.qc, ctx.bid, issues)
    if (fixed) issues = await loadIssues(ctx.qc, ctx.bid, p)
    if (issues.length) return showBlocked(ctx, p, issues)
  }
  const ok = await confirm({
    title: 'Commit stock to warehouse?',
    message: `This will add stock for ${p.lines.length} line(s) from ${p.humanId}. This cannot be undone without reverting delivery.`,
    confirmLabel: 'Commit stock',
  })
  if (!ok) return
  await commitPurchaseStockAfterConfirm(ctx, p)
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
    <Sheet open onClose={() => !saving && done(false)} title="Set stock unit"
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
    <dialog ref={ref} onCancel={() => finish('close')} aria-label="Set up units before commit" className="m-auto w-[min(480px,92vw)] rounded-lg bg-card p-0 backdrop:bg-black/40">
      <div className="flex max-h-[80dvh] flex-col gap-3 p-5">
        <h2 className="text-lg font-semibold">Set up units before commit</h2>
        <div className="overflow-y-auto">
          <p>Stock cannot be added until each line converts to the catalog stock unit.</p>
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
