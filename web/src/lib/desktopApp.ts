/** The Windows app (apps/windows) shows this same web app. It cannot get Web Push, so the page hands it each new alert. */
interface Host { postMessage(m: string): void }
const host = (): Host | null => (typeof window === 'undefined' ? null : ((window as unknown as { chrome?: { webview?: Host } }).chrome?.webview ?? null))

export const inDesktopApp = () => host() !== null
const line = (s: string) => s.replace(/\s+/g, ' ').trim()
/** A Windows message; a click on it opens `page`. */
export const tellDesktop = (title: string, words: string, page: string) => host()?.postMessage([title, words, page].map(line).join('\n'))
