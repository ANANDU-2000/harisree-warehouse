import { Link } from 'react-router'

/** Unknown URL: show a page instead of bouncing to the splash route (which rendered blank on a cold load). */
export function NotFound() {
  return (
    <div className="grid min-h-dvh place-items-center bg-bg p-6 text-center" data-testid="not-found">
      <div className="space-y-3">
        <p className="text-5xl font-extrabold text-primary">404</p>
        <h1 className="text-xl font-extrabold">Page not found</h1>
        <p className="text-body">This link does not exist or has moved.</p>
        <Link to="/home" className="inline-grid min-h-12 place-items-center rounded-full bg-primary px-6 font-bold text-white">Go to Home</Link>
      </div>
    </div>
  )
}
