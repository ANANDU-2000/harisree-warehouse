import { Construction } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Button, Card, PageHeader } from '@/ui'
import type { RouteSpec } from './routeTable'

/** Shown for routes that are not built yet. Users get a plain message; the developer detail stays in the data attributes. */
export function NotMigrated({ spec }: { spec: RouteSpec }) {
  const nav = useNavigate()
  return (
    <div>
      <PageHeader title="Coming soon" />
      <Card className="flex flex-col items-center gap-3 p-6 text-center" data-testid="not-migrated" data-source={spec.source} data-phase={spec.phase}>
        <Construction className="size-10 text-muted" />
        <p className="font-extrabold text-text">This page is not available yet</p>
        <p className="text-body">It is being prepared. You can keep working from Home.</p>
        <Button onClick={() => nav(-1)} variant="secondary">Go back</Button>
      </Card>
    </div>
  )
}
