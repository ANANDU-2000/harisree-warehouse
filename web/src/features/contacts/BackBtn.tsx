import { useNavigate } from 'react-router'
import { Button } from '@/ui'
export function BackBtn({ to }: { to?: string }) {
  const nav = useNavigate()
  return <Button small variant="ghost" onClick={() => (to ? nav(to) : nav(-1))}>Back</Button>
}
