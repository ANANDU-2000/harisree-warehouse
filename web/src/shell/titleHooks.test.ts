import { matchPath } from 'react-router'
import { expect, test } from 'vitest'
import { ROUTES } from '@/app/routeTable'
import { parentPath } from './titleHooks'

test('Back on a page opened from a link always leads to a page that exists', () => {
  const pages = ROUTES.filter((r) => r.shell !== 'none')
  const lost = pages.map((r) => [r.path, parentPath(r.path.replace(/:\w+/g, 'x1'), r.shell === 'staff' ? '/staff/home' : '/home')] as const)
    .filter(([, up]) => !pages.some((r) => matchPath(r.path, up)))
  expect(lost).toEqual([])
  expect(parentPath('/catalog/item/7/ledger', '/home')).toBe('/catalog/item/7')
  expect(parentPath('/supplier/7', '/home')).toBe('/contacts')
})
