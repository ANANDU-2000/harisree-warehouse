/**
 * Port of purchase/presentation/purchase_entry_wizard.dart (new + edit).
 * Phone: stepped Party & terms → Items → Review. Tablet/desktop: one scroll page.
 * Totals: POST /trade-purchases/preview-lines (server SSOT).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Mic } from '@/ui/icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBlocker, useNavigate, useParams, useSearchParams } from 'react-router'
import { ApiError } from '@/api/client'
import { useBusinessId, useIsStaff, usePermission, useSession } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, SkeletonList, confirm, useBreakpoint } from '@/ui'
import { toast } from '@/ui/Toast'
import { getTradePurchase, listTradePurchases, type Row } from './api'
import {
  applyBrokerDealDefaults, applySupplierSelection, clearLocalDraft, clearSupplier, draftFromServer, draftToBody, draftToPreviewBody,
  formatTradeValidateErrors, loadLocalDraft, localWipDraft, parseDec, saveLocalDraft, saveValidation, setBroker, setCommissionMode,
  stepBlockReasons, suggestedBrokerFigureMode, termsStepValidation, tradePurchaseMapLooksValid, CM_PERCENT, type LineDraft, type PurchaseDraft,
} from './domain/purchaseDraft'
import { inr } from './domain/detailDisplay'
import { parseTradePurchase } from './domain/tradePurchase'
import { invalidatePurchases } from './queries'
import { planPrefill, prefillIdsFromParams } from './links'
import { itemMemory, supplierUsualItems } from '@/features/learning/learning'
import { GuideButton } from '@/features/guide/GuideButton'
import { ItemEntrySheet } from './wizard/ItemEntrySheet'
import { ItemsList, ReviewStep, SavedSheet, SummaryStrip, type SavedChoice } from './wizard/ItemsReview'
import { WhatsAppCard } from './WhatsAppCard'
import { PartyStep, TermsStep } from './wizard/PartyTerms'
import { TalkLines } from './wizard/TalkLines'
import { unfinished } from './wizard/fromCard'
import { draftNow, setDraft, usePageForm, useWizardDraft } from './wizard/store'
import { note } from '@/features/advisor/actions'
import { PurchaseAdvice } from '@/features/advisor/AdviceLine'
import { useStartTalk } from '@/features/advisor/AdvisorHost'
import { isSynced, pageChanged, pageCloses, pageOpens, pageSaved, pageSaveEnds, pageSaves, useTalk } from '@/features/advisor/liveTalk'
import {
  createTradePurchase, getBroker, getSupplier, listBrokers, listCatalogItems, listSuppliers, nextTradeHumanId, previewTradePurchaseLines,
  tradeLastSupplierAutofill, updateTradePurchase, validateTradePurchase,
} from './wizardApi'

const sig = (d: PurchaseDraft) => JSON.stringify(draftToBody(d))
type DraftChip = 'dirty' | 'saving' | 'saved' | null

/** tradePurchasePreviewProvider: debounced server preview of the open draft. */
function usePreview(bid: string, d: PurchaseDraft) {
  const [state, setState] = useState<{ data: Row | null; loading: boolean }>({ data: null, loading: false })
  const key = d.supplierId && d.lines.length ? JSON.stringify(draftToPreviewBody(d)) : ''
  useEffect(() => {
    if (!key) { setState({ data: null, loading: false }); return }
    const ctrl = new AbortController()
    setState((s) => ({ ...s, loading: true }))
    const t = setTimeout(() => {
      previewTradePurchaseLines(bid, JSON.parse(key) as Row, ctrl.signal)
        .then((data) => setState({ data, loading: false }))
        .catch(() => { if (!ctrl.signal.aborted) setState({ data: null, loading: false }) })
    }, 380)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [bid, key])
  return state
}

export default function PurchaseWizardPage() {
  const { purchaseId } = useParams()
  const isEdit = !!purchaseId
  const canEdit = usePermission('purchase_edit')
  const navigate = useNavigate()
  if (isEdit && !canEdit) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
        <h1 className="text-xl font-bold text-text">Permission required</h1>
        <p className="text-body">You do not have permission to edit purchases.</p>
        <Button onClick={() => void navigate(`/purchase/detail/${purchaseId}`, { replace: true })}>View purchase details</Button>
      </div>
    )
  }
  return <Wizard key={purchaseId ?? 'new'} purchaseId={purchaseId ?? null} />
}

function Wizard({ purchaseId }: { purchaseId: string | null }) {
  const isEdit = !!purchaseId
  const bid = useBusinessId()
  const business = useSession((s) => s.business)
  const isStaff = useIsStaff()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const bp = useBreakpoint()
  const phone = bp === 'phone'
  const draft = useWizardDraft((s) => s.draft)
  const [step, setStep] = useState(0)
  const [boot, setBoot] = useState<{ loading: boolean; slow: boolean; error: string | null }>({ loading: isEdit, slow: false, error: null })
  const [bootNonce, setBootNonce] = useState(0)
  const [loaded, setLoaded] = useState<Row | null>(null)
  const [baseline, setBaseline] = useState<string>(() => sig(draftNow()))
  const [notice, setNotice] = useState<{ label: string } | null>(null)
  const [chip, setChip] = useState<DraftChip>(null)
  const [saving, setSaving] = useState(false)
  const [inlineError, setInlineError] = useState<string | null>(null)
  const [supplierError, setSupplierError] = useState<string | null>(null)
  const [brokerError, setBrokerError] = useState<string | null>(null)
  // "Item 2: ..." names the line: one tap opens it.
  const said = Number(/^Item (\d+)\b/.exec(inlineError ?? '')?.[1] ?? 0) - 1
  const wrongLine = said < draft.lines.length ? said : -1
  const refused = inlineError ?? supplierError ?? brokerError
  useEffect(() => { if (refused) note(`Not saved. The page said: ${refused}`) }, [refused])
  const [sheet, setSheet] = useState<{ open: boolean; index: number | null }>({ open: false, index: null })
  const [justAdded, setJustAdded] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ row: Row; wasEdit: boolean; fallback: { supplier: string | null; date: Date } } | null>(null)
  const [exitAsk, setExitAsk] = useState(false)
  const [priorityIds, setPriorityIds] = useState<string[]>([])
  const [prefillLine, setPrefillLine] = useState<LineDraft | null>(null)
  const prefillDone = useRef(false)
  const supplierSeq = useRef(0)
  const dirty = sig(draft) !== baseline
  const preview = usePreview(bid, draft)

  const suppliers = useQuery({ queryKey: ['wizard', bid, 'suppliers'], queryFn: () => listSuppliers(bid), enabled: !!bid })
  const brokers = useQuery({ queryKey: ['wizard', bid, 'brokers'], queryFn: () => listBrokers(bid), enabled: !!bid })
  const catalog = useQuery({ queryKey: ['wizard', bid, 'catalog'], queryFn: () => listCatalogItems(bid), enabled: !!bid })
  const nextId = useQuery({ queryKey: ['wizard', bid, 'next-human-id'], queryFn: () => nextTradeHumanId(bid), enabled: !!bid && !isEdit, staleTime: 0 })
  const lastBuys = useQuery({
    queryKey: ['wizard', bid, 'supplier-last'], enabled: !!bid, staleTime: 60_000,
    queryFn: async () => {
      const m = new Map<string, Date>()
      for (const p of await listTradePurchases(bid, { limit: 500 })) {
        const sid = String(p.supplier_id ?? '').trim()
        const d = new Date(String(p.purchase_date ?? ''))
        if (!sid || Number.isNaN(d.getTime())) continue
        const cur = m.get(sid)
        if (!cur || d > cur) m.set(sid, d)
      }
      return m
    },
  })

  /* ---- bootstrap ---- */
  useEffect(() => {
    if (!bid) return
    if (!isEdit) {
      useWizardDraft.getState().reset()
      setBaseline(sig(draftNow()))
      const local = localWipDraft(bid)
      if (local) {
        if (params.get('resumeDraft') === 'true' || params.get('resume') === '1') {
          const d = loadLocalDraft(bid)
          if (d) { useWizardDraft.getState().replace(d); setChip('saved') }
        } else setNotice({ label: local.label })
      }
      if (pageOpens()) setNotice(null) // begun by voice on another page: it goes on here
      return pageCloses
    }
    const ctrl = new AbortController()
    let left = false
    const kill = setTimeout(() => ctrl.abort(), 12_000)
    const slow = setTimeout(() => setBoot((b) => ({ ...b, slow: true })), 8_000)
    setBoot({ loading: true, slow: false, error: null })
    getTradePurchase(bid, purchaseId!, ctrl.signal)
      .then((raw) => {
        if (left) return
        if (!tradePurchaseMapLooksValid(raw)) throw new Error('incomplete')
        const d = draftFromServer(raw)
        useWizardDraft.getState().replace(d)
        setBaseline(sig(d))
        setLoaded(raw)
        setBoot({ loading: false, slow: false, error: null })
      })
      .catch((e: unknown) => {
        if (left) return
        const msg = e instanceof ApiError && e.status === 401
          ? 'Could not load your session. Sign in again to continue.'
          : 'Could not load this purchase. Check your connection, then tap Retry.'
        setBoot({ loading: false, slow: false, error: msg })
      })
      .finally(() => { clearTimeout(kill); clearTimeout(slow) })
    return () => { left = true; ctrl.abort(); clearTimeout(kill); clearTimeout(slow) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bid, purchaseId, bootNonce])

  /* ---- local draft autosave (new mode, 800ms) ---- */
  useEffect(() => {
    if (isEdit || !dirty || saving || saved || notice) return
    setChip('dirty')
    const t = setTimeout(() => { saveLocalDraft(bid, draftNow()); setChip('saved') }, 800)
    return () => clearTimeout(t)
  }, [draft, dirty, isEdit, bid, saving, saved, notice])

  const saveDraftNow = useCallback(() => {
    if (isEdit) return
    setChip('saving')
    saveLocalDraft(bid, draftNow())
    setChip('saved')
    toast.success('Draft saved on this device')
  }, [bid, isEdit])

  /* ---- live talk: the voice fills this page, a change by hand is told to the voice ---- */
  const startTalk = useStartTalk()
  const talkOn = useTalk((s) => s.phase !== 'off')
  const talking = useTalk((s) => s.phase !== 'off' || !!s.card)
  const halfSaid = useTalk((s) => !isEdit && unfinished(s.card).length > 0)
  const spoken = useTalk((s) => s.spoken)
  const voiceSaved = usePageForm((s) => s.voiceSaved)
  useEffect(() => {
    if (isEdit || !talking || saving || saved || isSynced(draft)) return
    const t = setTimeout(() => void pageChanged(bid).catch(() => undefined), 900)
    return () => clearTimeout(t)
  }, [draft, talking, isEdit, bid, saving, saved])
  const firstSpoken = useRef(spoken)
  useEffect(() => {
    const c = useTalk.getState().card
    if (isEdit || !phone || !c || spoken === firstSpoken.current) return
    setSheet((x) => (x.open ? x : { open: false, index: null }))
    setStep(!c.supplier.id ? 0 : !c.ready ? 1 : 2)
  }, [spoken, phone, isEdit])
  const firstSaved = useRef(voiceSaved)
  const refetchId = nextId.refetch
  useEffect(() => {
    if (isEdit || voiceSaved === firstSaved.current) return
    firstSaved.current = voiceSaved
    clearLocalDraft(bid)
    setBaseline(sig(draftNow()))
    setChip(null); setStep(0); setInlineError(null); setNotice(null)
    void refetchId()
  }, [voiceSaved, isEdit, bid, refetchId])

  /* ---- exit guard ---- */
  const guardOn = !isEdit && dirty && !saving && !saved
  const blocker = useBlocker(({ currentLocation, nextLocation }) => guardOn && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => { if (blocker.state === 'blocked') setExitAsk(true) }, [blocker.state])
  useEffect(() => {
    if (!guardOn) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [guardOn])
  const leave = () => void navigate('/purchase')
  const onBack = () => {
    if (saving) return
    if (phone && step > 0) { setStep((s) => s - 1); return }
    leave()
  }

  /* ---- party handlers ---- */
  const onSupplierPick = async (id: string, label: string) => {
    const seq = ++supplierSeq.current
    setDraft((d) => applySupplierSelection(d, id, label))
    setSupplierError(null); setBrokerError(null); setInlineError(null)
    try { localStorage.setItem('purchase_last_supplier_id', id) } catch { /* */ }
    try { await getSupplier(bid, id) } catch { /* non-fatal */ }
    if (seq !== supplierSeq.current) return
    try {
      const auto = await tradeLastSupplierAutofill(bid, id)
      if (seq !== supplierSeq.current) return
      const abid = String(auto.broker_id ?? '').trim()
      if (abid) {
        try {
          const b = await getBroker(bid, abid)
          if (seq !== supplierSeq.current) return
          setDraft((d) => { const x = setBroker(d, abid, String(b.name ?? '').trim() || 'Broker'); return Object.keys(b).length ? applyBrokerDealDefaults(x, b) : x })
        } catch { if (seq === supplierSeq.current) setDraft((d) => setBroker(d, abid, 'Broker')) }
      } else if (auto.source === 'supplier_last_trade') setDraft((d) => setBroker(d, null, null))
    } catch { /* autofill optional */ }
    try {
      const usual = await supplierUsualItems(bid, id)
      if (seq !== supplierSeq.current) return
      setPriorityIds(usual.map((x) => x.id))
    } catch { setPriorityIds([]) }
  }
  const onBrokerPick = async (id: string, label: string) => {
    setDraft((d) => setBroker(d, id, label)); setBrokerError(null)
    try { const b = await getBroker(bid, id); setDraft((d) => (d.brokerId === id ? applyBrokerDealDefaults(d, b) : d)) } catch { /* keep name */ }
  }
  /** onDefaultsResolved from the item sheet's last-defaults lookup. */
  const onDefaultsResolved = (d: Row) => {
    setDraft((x) => {
      let n = x
      const pd = Number.parseInt(String(d.payment_days ?? ''), 10)
      if (n.paymentDays == null && !Number.isNaN(pd)) n = { ...n, paymentDays: pd }
      const bId = String(d.broker_id ?? '').trim()
      if (!n.brokerId && bId) n = setBroker(n, bId, String(d.broker_name ?? '').trim() || 'Broker')
      return n
    })
  }

  /* ---- deep link prefill: /purchase/new?items=a,b&qty= (low stock Order, scan Add to Purchase, reorder list) ---- */
  useEffect(() => {
    if (isEdit || prefillDone.current || !catalog.data || !suppliers.data || !brokers.data) return
    const ids = prefillIdsFromParams(params)
    if (!ids.length) { prefillDone.current = true; return }
    prefillDone.current = true
    const plan = planPrefill(catalog.data, ids, Number(params.get('qty')) || undefined)
    if (!plan.lines.length) { toast.error('That item is no longer in the catalog.'); return }
    plan.supplierId = params.get('supplierId') || plan.supplierId
    setNotice(null)
    const bro = plan.brokerId ? brokers.data.find((x) => String(x.id) === plan.brokerId) : null
    void (async () => {
      // No supplier given: start with the one who usually sells the first item. It can be changed as before.
      if (!plan.supplierId) { const m = await itemMemory(bid, plan.lines[0]!.catalogItemId!).catch(() => null); plan.supplierId = m?.usual.supplier?.id ?? m?.last?.supplier?.id ?? null }
      const sup = plan.supplierId ? suppliers.data.find((x) => String(x.id) === plan.supplierId) : null
      if (sup) await onSupplierPick(String(sup.id), String(sup.name ?? '').trim() || 'Supplier')
      if (bro) setDraft((d) => (d.brokerId ? d : setBroker(d, String(bro.id), String(bro.name ?? '').trim() || 'Broker')))
      if (plan.lines.length === 1) { setPrefillLine(plan.lines[0]!); if (sup) { if (phone) setStep(1); setSheet({ open: true, index: null }) } else { toast.info('Pick a supplier, then add the item.'); if (phone) setStep(0) } }
      else { setDraft((d) => ({ ...d, lines: [...d.lines, ...plan.lines] })); if (phone) setStep(sup ? 1 : 0); if (!sup) toast.info('Pick a supplier for the selected items.') }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, catalog.data, suppliers.data, brokers.data])

  /* ---- items ---- */
  const openItemSheet = (index: number | null) => {
    if (!draft.supplierId) { toast.error('Choose a supplier first.'); if (phone) setStep(0); return }
    if (!catalog.data) { toast.info('Catalog is still loading. Wait a moment and try again.'); return }
    if (index != null && !draft.lines[index]) { toast.error('That line is no longer available — add a new item.'); return }
    editedId.current = index == null ? null : draft.lines[index]?.catalogItemId ?? null
    setSheet({ open: true, index })
  }
  const editedId = useRef<string | null>(null)
  const commitLine = (line: LineDraft, close: boolean) => {
    // The voice may have moved the lines while the sheet was open: the line is found again by its item.
    const at = sheet.index != null && editedId.current ? draftNow().lines.findIndex((l) => l.catalogItemId === editedId.current) : sheet.index
    const idx = at === -1 ? null : at
    setDraft((d) => ({ ...d, lines: idx != null ? d.lines.map((l, i) => (i === idx ? line : l)) : [...d.lines, line] }))
    setJustAdded(idx == null ? line.itemName : null)
    setInlineError(null)
    setPrefillLine(null)
    if (close) setSheet({ open: false, index: null })
  }

  /* ---- steps ---- */
  const wizNext = () => {
    const r = stepBlockReasons(draftNow())
    if (step === 0) {
      if (r.from0) { setSupplierError('Select a supplier.'); return }
      if (r.from1) { setInlineError(r.from1); return }
      setStep(1)
    } else if (step === 1) {
      if (r.from2) { setInlineError(r.from2); return }
      const d = draftNow()
      if (d.brokerId && d.commissionMode !== CM_PERCENT && !d.commissionMoney) setDraft((x) => setCommissionMode(x, suggestedBrokerFigureMode(x.lines)))
      setInlineError(null)
      setStep(2)
    }
  }

  /* ---- save ---- */
  const save = async (force = false) => {
    if (saving) return
    const d = draftNow()
    const open = isEdit ? undefined : unfinished(useTalk.getState().card)[0]
    if (open) { setInlineError(`${open.l.item.name || `Item ${open.i + 1}`} is not finished. Say or fill what is missing, or remove it.`); if (phone) setStep(1); return }
    const v = saveValidation(d)
    if (v.errorMessage) {
      if (!d.supplierId) { setSupplierError(v.errorMessage); if (phone) setStep(0) }
      else { setInlineError(v.errorMessage); if (phone) setStep(1) }
      return
    }
    if (v.lineErrors.size) {
      const [i, msg] = [...v.lineErrors.entries()][0]!
      setInlineError(`Item ${i + 1}: ${msg}`); if (phone) setStep(1); return
    }
    const termsErr = termsStepValidation(d)
    if (termsErr) { setBrokerError(termsErr); if (phone) setStep(0); return }
    if (!force && !(phone && step === 2)) {
      const ok = await confirm({
        title: 'Confirm purchase save?', confirmLabel: 'Save',
        message: isEdit ? 'Save changes to this purchase?' : 'Saving will submit this purchase to your records. Continue?',
      })
      if (!ok) return
    }
    if (draftNow() !== d) { setInlineError('The purchase changed while you were saving. Check it, then press Save again.'); return }
    if (!isEdit && !pageSaves()) return
    setSaving(true); setInlineError(null)
    try {
      const body = draftToBody(d, force)
      if (!force) {
        let val: Row
        try { val = await validateTradePurchase(bid, body) } catch {
          setInlineError('Could not validate purchase with the server. Check your connection.'); return
        }
        if (val.ok === false) { setInlineError(formatTradeValidateErrors(val)); return }
      }
      const row = isEdit ? await updateTradePurchase(bid, purchaseId!, body) : await createTradePurchase(bid, body)
      void invalidatePurchases(qc, bid)
      if (!isEdit) { clearLocalDraft(bid); pageSaved() }
      const fallback = { supplier: d.supplierName, date: d.purchaseDate }
      useWizardDraft.getState().reset()
      setBaseline(sig(draftNow()))
      setChip(null); setStep(0)
      setSaved({ row, wasEdit: isEdit, fallback })
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.code === 'DUPLICATE_PURCHASE_DETECTED') {
        setSaving(false)
        const again = await confirm({ title: 'Similar purchase already exists', message: 'A purchase that looks like this is already recorded for this date. Continue?', confirmLabel: 'Save anyway' })
        if (again) await save(true)
        return
      }
      if (isEdit && e instanceof ApiError && e.status === 409 && e.code === 'PURCHASE_ALREADY_COMMITTED') setInlineError('Committed to stock — contact owner to adjust')
      else setInlineError(friendlyApiError(e))
    } finally { setSaving(false); if (!isEdit) pageSaveEnds() }
  }

  /* ---- keyboard: Ctrl/Cmd+S draft, Ctrl/Cmd+Enter save ---- */
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || sheet.open || saved) return
      if (e.key.toLowerCase() === 's') { e.preventDefault(); saveDraftNow() }
      else if (e.key === 'Enter') { e.preventDefault(); void saveRef.current() }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [sheet.open, saved, saveDraftNow])

  /* ---- saved sheet actions ---- */
  const onSaved = async (c: SavedChoice) => {
    const s = saved
    if (!s) return
    const id = String(s.row.id ?? '')
    const go = (to: string) => { setSaved(null); void navigate(to) }
    switch (c) {
      case 'delivery_yes': go(`/purchase/receive/${id}`); break
      case 'delivery_no': go('/purchase'); break
      case 'add_more': setSaved(null); setStep(0); if (isEdit) void navigate('/purchase/new'); break
      case 'edit_missing': go(`/purchase/edit/${id}`); break
      case 'later_missing': break
      case 'home': go(isStaff ? '/purchase' : '/home'); break
      case 'detail': go(`/purchase/detail/${id}`); break
      case 'print': {
        const pdf = await import('./pdf/purchasePdf')
        const p = parseTradePurchase(s.row)
        const r = await pdf.printPurchasePdf(bid, p, business)
        if (r.ok) toast.success(r.message); else toast.error(r.message)
        break
      }
      case 'email': {
        const p = parseTradePurchase(s.row)
        const subject = `Purchase ${p.humanId}`
        const bodyTxt = `Purchase ${p.humanId}\nSupplier: ${p.supplierName ?? '—'}\nDate: ${p.purchaseDate}\nTotal: ${inr(p.totalAmount)}\n`
        window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyTxt)}`
        break
      }
    }
  }

  /* ---- supplier list filtered by catalog default suppliers of current lines ---- */
  const supplierRows = useMemo(() => {
    const rows = suppliers.data ?? []
    const allowed = new Set<string>()
    for (const l of draft.lines) {
      const r = catalog.data?.find((c) => String(c.id) === l.catalogItemId)
      for (const s of (Array.isArray(r?.default_supplier_ids) ? r.default_supplier_ids : []) as unknown[]) allowed.add(String(s))
    }
    if (!allowed.size) return rows
    return rows.filter((s) => allowed.has(String(s.id)) || String(s.id) === draft.supplierId)
  }, [suppliers.data, catalog.data, draft.lines, draft.supplierId])

  /* ---- render ---- */
  const title = isEdit ? 'Edit purchase' : 'New purchase'
  const humanId = isEdit ? (loaded ? String(loaded.human_id ?? '') || null : null) : (nextId.data?.human_id ?? null)
  const loadedStatus = loaded ? { derived: String(loaded.derived_status ?? loaded.status ?? ''), remaining: parseDec(loaded.remaining) ?? 0 } : null
  const party = (
    <PartyStep isEdit={isEdit} humanId={humanId} loadedStatus={loadedStatus}
      suppliers={{ rows: supplierRows, loading: suppliers.isLoading, error: suppliers.isError, reload: () => void suppliers.refetch() }}
      brokers={{ rows: brokers.data ?? [], loading: brokers.isLoading, error: brokers.isError, reload: () => void brokers.refetch() }}
      lastPurchaseById={lastBuys.data ?? new Map()} supplierError={supplierError} brokerError={brokerError}
      onSupplierPick={(id, l) => void onSupplierPick(id, l)}
      onSupplierClear={() => { supplierSeq.current++; setDraft(clearSupplier); setPriorityIds([]) }}
      onBrokerPick={(id, l) => void onBrokerPick(id, l)} onChanged={() => setInlineError(null)} />
  )
  const items = (
    <div className="flex flex-col gap-3">
      {!isEdit && <TalkLines />}
      {(draft.lines.length > 0 || !halfSaid) && <ItemsList preview={preview.data} onAdd={() => openItemSheet(null)} onEdit={(i) => openItemSheet(i)}
        justAdded={justAdded} onDismissJustAdded={() => setJustAdded(null)} />}
    </div>
  )
  const chipText = chip === 'dirty' ? 'Unsaved changes' : chip === 'saving' ? 'Saving…' : chip === 'saved' ? 'Saved' : null

  if (boot.loading || boot.error) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center" data-testid="wizard-boot">
        {boot.error ? (
          <>
            <p className="text-body">{boot.error}</p>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => void navigate('/purchase')}>Back</Button>
              <Button onClick={() => setBootNonce((n) => n + 1)}>Retry</Button>
            </div>
          </>
        ) : <div><SkeletonList rows={4} />{boot.slow && <p className="mt-3 text-center text-sm text-muted">Slow connection — still loading…</p>}</div>}
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 pb-[calc(7rem+var(--talk-dock,0px))]" data-testid="purchase-wizard">
      <header data-keep-back className="flex items-center gap-2 max-tablet:sticky max-tablet:top-0 max-tablet:z-20 max-tablet:-mx-4 max-tablet:-mt-2 max-tablet:min-h-12 max-tablet:gap-1 max-tablet:border-b max-tablet:border-border max-tablet:bg-card max-tablet:px-1 max-tablet:pr-3">
        <button type="button" aria-label="Back" disabled={saving} onClick={onBack} className="flex size-11 items-center justify-center gap-1.5 rounded-full text-[15px] font-semibold hover:bg-surface2 tablet:w-auto tablet:px-3"><ArrowLeft className="size-5" /><span className="max-tablet:hidden">Back</span></button>
        <h1 className="min-w-0 flex-1 truncate text-[17px] font-bold leading-tight text-text tablet:text-[1.375rem]">{title}</h1>
        <GuideButton topic="purchase-new" className="grid size-11 shrink-0 place-items-center rounded-full text-body hover:bg-surface2 tablet:hidden" />
        {!isEdit && !isStaff && !talkOn && <button type="button" onClick={() => void startTalk()} aria-label="Fill this page by voice" data-testid="wizard-talk" className="flex size-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-primary-soft text-[15px] font-semibold text-primary tablet:w-auto tablet:px-3"><Mic className="size-5" aria-hidden /><span className="max-tablet:hidden">Speak</span></button>}
        {!isEdit && (
          <>
            {chipText && <span className="sr-only tablet:not-sr-only max-w-[6.5rem] truncate rounded-full bg-surface2 px-2.5 py-1 text-xs font-semibold text-body" data-testid="draft-chip">{chipText}</span>}
            <Button small variant="secondary" disabled={saving} onClick={saveDraftNow}>Save draft</Button>
          </>
        )}
      </header>

      {phone && !isEdit && (
        <nav aria-label="Progress" className="-mt-1" data-testid="wizard-progress">
          <ol className="flex gap-2" aria-hidden>
            {['Supplier', 'Items', 'Review'].map((l, i) => (
              <li key={l} className={'flex flex-1 items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold ' + (i === step ? 'bg-text text-white' : i < step ? 'bg-primary-soft text-primary' : 'bg-surface2 text-muted')}>
                <span className={'grid size-5 place-items-center rounded-full text-[11px] ' + (i === step ? 'bg-white text-text' : i < step ? 'bg-primary text-white' : 'bg-card text-muted')}>{i < step ? '✓' : i + 1}</span>{l}
              </li>
            ))}
          </ol>
          <p className="sr-only">{'Step ' + (step + 1) + ' of 3 · ' + ['Supplier and terms', 'Items', 'Review'][step]}</p>
        </nav>
      )}

      {notice && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-info-bg p-3" data-testid="saved-draft-notice">
          <p className="basis-full font-semibold text-info tablet:basis-0 tablet:flex-1">{`You have a saved draft (${notice.label}).`}</p>
          <Button small onClick={() => {
            const d = loadLocalDraft(bid)
            if (d) { useWizardDraft.getState().replace(d); setChip('saved') }
            setNotice(null)
          }}>Resume</Button>
          <Button small variant="secondary" onClick={async () => {
            if (await confirm({ title: 'Discard saved draft?', message: 'The draft will be deleted and cannot be brought back.', confirmLabel: 'Discard', cancelLabel: 'Keep draft', danger: true })) {
              clearLocalDraft(bid); setNotice(null)
            }
          }}>Discard draft</Button>
        </div>
      )}

      {phone ? (
        <>
          {step === 0 && <>
            <div className="border-b border-border pb-5 last:border-0">{party}</div>
            <div className="border-b border-border pb-5 last:border-0"><TermsStep onChanged={() => setInlineError(null)} /></div>
          </>}
          {step === 1 && <>{items}<SummaryStrip preview={preview.data} loading={preview.loading} /></>}
          {step === 2 && <ReviewStep preview={preview.data} showProfit={!isStaff} onEditLine={(i) => openItemSheet(i)} />}
        </>
      ) : (
        <>
          <div className="rounded-lg border border-border bg-card p-4">{party}</div>
          <div className="rounded-lg border border-border bg-card p-4"><TermsStep onChanged={() => setInlineError(null)} /></div>
          <div className="rounded-lg border border-border bg-card p-4">{items}</div>
        </>
      )}

      {!isEdit && !inlineError && <PurchaseAdvice bid={bid} off={talking || sheet.open || saving} />}
      {inlineError && (
        <div className="flex items-center gap-2 rounded-md bg-error-bg px-3 py-2">
          <p role="alert" className="min-w-0 flex-1 font-semibold text-error" data-testid="wizard-error">{inlineError}</p>
          {wrongLine >= 0 && !talking && <button type="button" className="min-h-11 shrink-0 px-2 font-semibold text-primary" onClick={() => setSheet({ open: true, index: wrongLine })}>{`Open item ${wrongLine + 1}`}</button>}
        </div>
      )}

      <footer className={'fixed inset-x-0 bottom-[var(--talk-dock,0px)] z-20 border-t border-white/60 bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-xl ' + (talking && !isEdit ? 'md:sticky md:inset-x-auto md:rounded-2xl md:border md:border-border' : 'md:static md:border-0 md:bg-transparent md:p-0')}>
        <div className={'mx-auto flex max-w-5xl gap-3 ' + (talking && !isEdit && !phone ? 'flex-row-reverse items-center' : 'flex-col')}>
          {!phone && <SummaryStrip preview={preview.data} loading={preview.loading} slim={talking && !isEdit} />}
          <div className="flex gap-2">
            {phone && step < 2 ? (
              <Button block onClick={wizNext}>{step === 0 ? 'Continue →' : 'Review purchase →'}</Button>
            ) : (
              <Button block loading={saving} onClick={() => void save()}>{isEdit ? 'Save changes' : 'Save'}</Button>
            )}
          </div>
        </div>
      </footer>

      <ItemEntrySheet open={sheet.open} catalog={catalog.data ?? []} initial={sheet.index != null ? draft.lines[sheet.index] ?? null : prefillLine}
        isEdit={sheet.index != null} supplierId={draft.supplierId} brokerId={draft.brokerId} priorityIds={priorityIds}
        onCommit={commitLine} onClose={() => { setSheet({ open: false, index: null }); setPrefillLine(null) }} onDefaultsResolved={onDefaultsResolved} />

      <SavedSheet saved={saved?.row ?? null} wasEdit={saved?.wasEdit ?? false} fallback={saved?.fallback ?? { supplier: null, date: new Date() }}
        send={saved && !isStaff && <WhatsAppCard bid={bid} p={parseTradePurchase(saved.row)} business={business} prices lead={false} />}
        onChoose={(c) => void onSaved(c)} />

      {exitAsk && (
        <div role="dialog" aria-label="Save your progress?" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="flex w-[min(440px,92vw)] flex-col gap-4 rounded-lg bg-card p-5">
            <h2 className="text-lg font-semibold">Save your progress?</h2>
            <p className="text-body">You have an unsaved purchase draft. Save it locally, discard it, or keep editing.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => { setExitAsk(false); if (blocker.state === 'blocked') blocker.reset() }}>Keep editing</Button>
              <Button variant="secondary" onClick={() => { clearLocalDraft(bid); setBaseline(sig(draftNow())); setExitAsk(false); if (blocker.state === 'blocked') blocker.proceed() }}>Discard</Button>
              <Button onClick={() => { saveLocalDraft(bid, draftNow()); setChip('saved'); setExitAsk(false); if (blocker.state === 'blocked') blocker.proceed() }}>Save draft</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
