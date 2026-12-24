/** New versions reach people by themselves. The reload happens only on a page nobody has touched, so nothing typed is lost; otherwise the "new version" bar asks. */
export function keepUpToDate() {
  // A page of an older version is gone from the server: load the new version, once.
  window.addEventListener('vite:preloadError', () => {
    if (Date.now() - Number(sessionStorage.getItem('hx-reloaded') ?? 0) < 60_000) return
    sessionStorage.setItem('hx-reloaded', String(Date.now()))
    window.location.reload()
  })
  if (!('serviceWorker' in navigator)) return
  const sw = navigator.serviceWorker
  let touched = false
  for (const e of ['pointerdown', 'keydown']) window.addEventListener(e, () => { touched = true }, { once: true, capture: true })
  if (sw.controller) sw.addEventListener('controllerchange', () => { if (!touched) window.location.reload() }, { once: true })

  // The app stays open for days on some phones: look for a new version when it comes back to the front, and every half hour.
  let last = Date.now()
  const look = () => {
    if (document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - last < 5 * 60_000) return
    last = Date.now()
    void sw.getRegistration().then((r) => r?.update()).catch(() => undefined)
  }
  document.addEventListener('visibilitychange', look)
  setInterval(look, 30 * 60_000)
  // Later, quietly: the other pages, for use without a connection.
  setTimeout(() => { void sw.ready.then((r) => r.active?.postMessage('fill')) }, 8000)
}
