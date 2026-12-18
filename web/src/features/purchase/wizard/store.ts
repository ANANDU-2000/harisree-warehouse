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
export const useDraft = <T,>(sel: (d: PurchaseDraft) => T) => useWizardDraft((s) => sel(s.draft))
export const draftNow = () => useWizardDraft.getState().draft
export const setDraft = (fn: (d: PurchaseDraft) => PurchaseDraft) => useWizardDraft.getState().set(fn)
