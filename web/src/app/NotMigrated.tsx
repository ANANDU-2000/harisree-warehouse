import { useLocation } from 'react-router'
import { Card, PageHeader } from '@/ui'
import type { RouteSpec } from './routeTable'

/** Shown for every route not ported yet, so a missing screen is visible, never silently absent. */
export function NotMigrated({ spec }: { spec: RouteSpec }) {
  const loc = useLocation()
  return (
    <div>
      <PageHeader title="Not migrated yet" subtitle={loc.pathname} />
      <Card className="flex flex-col gap-2" data-testid="not-migrated">
        <p className="text-body">
          This screen is scheduled for <strong>Phase {spec.phase}</strong>.
        </p>
        <p className="text-sm break-all text-muted">Port from: {spec.source}</p>
      </Card>
    </div>
  )
}
