/** Opens the voice guide from anywhere. It only explains: it never saves or changes anything. */
import { create } from 'zustand'
import type { Lang } from './steps'

const LANG = 'hx.guide.lang', MUTE = 'hx.guide.mute'
const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }

interface Guide {
  topic: string | null
  /** going through every page */
  whole: boolean
  lang: Lang
  sound: boolean
  open: (topic: string, whole?: boolean) => void
  close: () => void
  setLang: (l: Lang) => void
  setSound: (on: boolean) => void
}
export const useGuide = create<Guide>((set) => ({
  topic: null, whole: false, lang: read(LANG) === 'ml' ? 'ml' : 'en', sound: read(MUTE) !== '1',
  open: (topic, whole = false) => set({ topic, whole }),
  close: () => set({ topic: null, whole: false }),
  setLang: (lang) => { keep(LANG, lang); set({ lang }) },
  setSound: (sound) => { keep(MUTE, sound ? '0' : '1'); set({ sound }) },
}))

const seenKey = (user: string) => `hx.guide.seen.${user}`
export const guideSeen = (user: string) => read(seenKey(user)) === '1'
export const markGuideSeen = (user: string) => keep(seenKey(user), '1')
