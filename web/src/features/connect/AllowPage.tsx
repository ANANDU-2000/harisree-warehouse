/** /connect/allow: Claude or ChatGPT asks to connect. The owner is signed in to Harisree here and presses Allow; the AI tool never sees the password. */
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { api, bizPath } from '@/api/client'
import { askIsOld, forgetIntendedRoute } from '@/auth/intendedRoute'
import { useSession } from '@/auth/session'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, SkeletonList } from '@/ui'
import { Check, X } from '@/ui/icons'

const KEYS = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'resource'] as const

const OLD = 'This request is too old. Close this window, go back to the AI tool and press Connect again.'

export default function AllowPage() {
  const [sp] = useSearchParams()
  const nav = useNavigate()
  const loc = useLocation()
  const here = loc.pathname + loc.search
  const business = useSession((s) => s.business)
  const bid = business?.id ?? ''
  const owner = (business?.role ?? '').toLowerCase() === 'owner'
  const body = Object.fromEntries(KEYS.map((k) => [k, sp.get(k) ?? '']))
  const ask = useQuery({ queryKey: ['connect-ask', bid, sp.toString()], enabled: !!bid && owner, retry: false, queryFn: () => api<{ name: string; on: boolean }>(bizPath(bid, '/connected-ai/ask'), { method: 'POST', body }) })
  const answer = useMutation({
    mutationFn: async (yes: boolean) => {
      if (yes && askIsOld(here)) throw new Error(OLD)
      if (yes && !ask.data!.on) await api(bizPath(bid, '/connected-ai'), { method: 'PUT', body: { on: true } })
      return api<{ to: string }>(bizPath(bid, `/connected-ai/${yes ? 'allow' : 'refuse'}`), { method: 'POST', body })
    },
    onSuccess: (r) => { forgetIntendedRoute(); window.location.assign(r.to) },
  })
  const name = ask.data?.name ?? ''
  const home = () => { forgetIntendedRoute(); void nav('/home') }
  const busy = answer.isPending || answer.isSuccess
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4 py-8" data-testid="allow-page">
      <div className="grid w-full max-w-[440px] gap-4 rounded-3xl border border-border bg-card p-5">
        <div className="flex items-center gap-3"><img src="/brand/logo.webp" alt="" className="size-10 rounded-full object-cover" /><p className="text-[17px] font-bold text-text">Harisree</p></div>
        {!owner ? (
          <><h1 className="text-[22px] leading-7 font-bold text-text">Only the owner can do this</h1><p className="text-base text-body">Sign in with the owner’s account to connect an AI tool.</p><Button onClick={home}>Back to the app</Button></>
        ) : ask.isLoading ? <SkeletonList rows={3} /> : !ask.data ? (
          <><h1 className="text-[22px] leading-7 font-bold text-text">Not allowed</h1><p role="alert" className="text-base text-body">{friendlyApiError(ask.error)}</p><Button onClick={home}>Back to the app</Button></>
        ) : (
          <>
            <h1 className="text-[22px] leading-7 font-bold text-text">Allow {name} to use Harisree?</h1>
            <ul className="grid gap-3 text-base leading-6 text-text">
              <li className="flex gap-2.5"><Check className="mt-0.5 size-5 shrink-0 text-success" />It can see stock, purchases, suppliers, rates and reports.</li>
              <li className="flex gap-2.5"><Check className="mt-0.5 size-5 shrink-0 text-success" />It can prepare a purchase, item or change for you.</li>
              <li className="flex gap-2.5"><X className="mt-0.5 size-5 shrink-0 text-error" />It can never save. You check and tap Save in Harisree.</li>
            </ul>
            <p className="rounded-xl bg-primary-soft px-3 py-2.5 text-[15px] leading-6 text-text">What it reads goes to the servers of {name}. Only allow this if you started it yourself. You can disconnect in Settings, Connected AI.</p>
            {!ask.data.on && <p className="text-[15px] font-semibold text-text">Outside AI is off now. Allow turns it on.</p>}
            {answer.isError && <p role="alert" className="text-[15px] font-semibold text-error">{answer.error.message === OLD ? OLD : friendlyApiError(answer.error)}</p>}
            <p className="text-[15px] leading-6 text-body">Stay in this window. After Allow it goes back to {name} by itself.</p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" disabled={busy} onClick={() => answer.mutate(false)}>Do not allow</Button>
              <Button disabled={busy} onClick={() => answer.mutate(true)} data-testid="allow-yes">{busy ? 'Wait…' : 'Allow'}</Button>
            </div>
          </>
        )}
        <Link to="/settings/connected-ai" className="text-center text-[15px] font-semibold text-link" onClick={forgetIntendedRoute}>What is this?</Link>
      </div>
    </main>
  )
}
