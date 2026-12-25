/** /get-app: one link for everybody, also before sign-in. The files are made by .github/workflows/apps.yml and lie in /download/ on the shop's own server. */
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useSession } from '@/auth/session'
import { inDesktopApp } from '@/lib/desktopApp'
import { BackBtn } from '@/features/contacts/BackBtn'
import { PageHeader } from '@/ui'
import { Download } from '@/ui/icons'

interface Apps { version: string; android: string; windows: string }
export type Device = 'android' | 'iphone' | 'computer'
export function deviceOf(ua: string, touches: number): Device {
  if (/android/i.test(ua)) return 'android'
  return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && touches > 1) ? 'iphone' : 'computer'
}
/** The server answers an unknown address with the start page: then the apps are not there yet. */
export async function readApps(): Promise<Apps | null> {
  // eslint-disable-next-line no-restricted-globals -- a file beside the app, not the API
  const r = await fetch('/download/apps.json', { cache: 'no-store' })
  if (!r.ok || !r.headers.get('content-type')?.includes('json')) return null
  const a = (await r.json()) as Partial<Apps>
  return typeof a.version === 'string' && typeof a.android === 'string' && typeof a.windows === 'string' ? (a as Apps) : null
}

const Steps = ({ items }: { items: string[] }) => <ol className="grid list-decimal gap-2 pl-6 text-base leading-7 text-body marker:font-bold marker:text-primary">{items.map((s) => <li key={s} className="pl-1">{s}</li>)}</ol>
const Card = ({ title, sub, children }: { title: string; sub: string; children: ReactNode }) => (
  <section className="grid gap-3 rounded-2xl border border-border bg-card p-4"><div><h2 className="text-lg leading-6 font-bold text-text">{title}</h2><p className="text-[15px] leading-6 text-muted">{sub}</p></div>{children}</section>
)

export default function GetAppPage() {
  const nav = useNavigate()
  const signedIn = useSession((s) => s.status === 'signedIn')
  const apps = useQuery({ queryKey: ['apps'], queryFn: readApps, retry: 1 })
  const me = deviceOf(navigator.userAgent, navigator.maxTouchPoints)
  const file = (name: string | undefined, label: string) => name
    ? <a href={`/download/${name}`} download data-testid="get-file" className="inline-flex min-h-[50px] w-fit max-w-full items-center gap-2 rounded-xl bg-primary px-5 text-base font-bold text-white active:bg-primary-pressed"><Download className="size-5 shrink-0" aria-hidden />{label}</a>
    : <p className="text-base font-semibold text-text">{apps.isLoading ? 'Looking for the file…' : 'The file is not ready yet. Try again later.'}</p>
  const cards: Record<Device, ReactNode> = {
    android: (
      <Card key="android" title="Android phone" sub="Phone alerts, camera, voice, and Share to Harisree">
        {file(apps.data?.android, 'Get the Android app')}
        <Steps items={['Tap the button. If the phone warns about the file, tap Download anyway.', 'Open the file. If it asks, allow your browser to install apps, then go back.', 'Tap Install, then Open, and sign in.', 'If you see an older Harisree icon, remove that one.']} />
      </Card>),
    computer: (
      <Card key="computer" title="Windows computer" sub="Windows 10 or 11. An icon on the desktop, and messages for alerts while it is open">
        {inDesktopApp() ? <p className="text-base font-semibold text-text">You are using it now.</p> : <>
          {file(apps.data?.windows, 'Get the Windows app')}
          <Steps items={['Click the button, then open the file.', 'If Windows shows a blue box, click More info, then Run anyway. It appears because the app has no paid certificate.', 'Harisree opens by itself. Sign in.']} /></>}
      </Card>),
    iphone: (
      <Card key="iphone" title="iPhone or iPad" sub="No file is needed">
        <Steps items={['Open this page in Safari.', 'Tap the Share button, then Add to Home Screen.', 'Open Harisree from the Home Screen and sign in.']} />
      </Card>),
  }
  const order = [me, ...(['android', 'computer', 'iphone'] as const).filter((d) => d !== me)]
  return (
    <main className="min-h-dvh bg-bg px-4 py-4" data-testid="get-app">
      <div className="mx-auto grid max-w-xl gap-4 pb-10">
        <PageHeader title="Get the app" back={<BackBtn to={signedIn ? '/settings' : '/login'} />} />
        <p className="text-base leading-7 text-body">The app always shows the newest version. Nobody has to install it again after a change.</p>
        {order.map((d) => cards[d])}
        {apps.data && <p className="text-[15px] text-muted">App version {apps.data.version}</p>}
        {!signedIn && <button type="button" className="min-h-11 w-fit text-base font-semibold text-link" onClick={() => void nav('/login')}>Use it in this browser</button>}
      </div>
    </main>
  )
}
