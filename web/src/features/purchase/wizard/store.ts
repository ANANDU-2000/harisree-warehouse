/** Riverpod purchaseDraftProvider → one zustand store for the open wizard. */
import { create } from 'zustand'
import { initialDraft, type PurchaseDraft } from '../domain/purchaseDraft'

interface WizardDraftState {
  draft: PurchaseDraft
  set: (fn: (d: PurchaseDraft) => PurchaseDraft) => void
  replace: (d: PurchaseDraft) => void
  reset: () => void
}
export const useWizardDraft = create<WizardDraftState>((set) => ({
  draft: initialDraft(),
  set: (fn) => set((s) => ({ draft: fn(s.draft) })),
  replace: (d) => set({ draft: d }),
  reset: () => set({ draft: initialDraft() }),
}))
/** The New purchase page is open: a live talk fills this page, not a form of its own. `voiceSaved` counts the bills a spoken yes has saved from it. */
export const usePageForm = create<{ on: boolean; voiceSaved: number }>(() => ({ on: false, voiceSaved: 0 }))
export const pageOpen = () => usePageForm.getState().on
export const useDraft = <T,>(sel: (d: PurchaseDraft) => T) => useWizardDraft((s) => sel(s.draft))
export const draftNow = () => useWizardDraft.getState().draft
export const setDraft = (fn: (d: PurchaseDraft) => PurchaseDraft) => useWizardDraft.getState().set(fn)
