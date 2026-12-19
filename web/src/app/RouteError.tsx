import { useRouteError } from 'react-router'
import { Button } from '@/ui'

/** Top-level error boundary: a render crash shows a recoverable screen instead of a blank page. */
export function RouteError() {
  const err = useRouteError()
  const msg = err instanceof Error ? err.message : 'Something went wrong.'
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center" data-testid="route-error">
      <div className="max-w-sm space-y-3">
        <h1 className="text-xl font-extrabold">This screen hit a problem</h1>
        <p className="text-body">{msg}</p>
        <div className="flex justify-center gap-2">
          <Button onClick={() => window.location.reload()}>Reload</Button>
          <Button variant="secondary" onClick={() => { window.location.href = '/' }}>Go home</Button>
        </div>
      </div>
    </main>
  )
}
