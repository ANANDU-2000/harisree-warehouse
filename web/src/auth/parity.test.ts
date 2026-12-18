/**
 * Parity guards: fail the build if the web app drifts from the backend/Flutter sources.
 * Reads the real source files so nothing is re-typed by hand.
 */
// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ALIASES, ROUTES } from '@/app/routeTable'
import { PERMISSION_KEYS, roleDefaults } from './permissions'

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..')
const read = (p: string) => readFileSync(resolve(root, p), 'utf8')

describe('permissions match backend/app/services/permissions.py', () => {
  const py = read('backend/app/services/permissions.py')

  it('same permission keys', () => {
    const block = py.match(/PERMISSION_KEYS = \(([\s\S]*?)\)/)![1]!
    const keys = [...block.matchAll(/"([a-z_]+)"/g)].map((m) => m[1])
    expect([...PERMISSION_KEYS]).toEqual(keys)
  })

  for (const role of ['manager', 'staff'] as const) {
    it(`${role} defaults`, () => {
      const block = py.match(new RegExp(`"${role}": \\{([\\s\\S]*?)\\}`))![1]!
      const fromPy = Object.fromEntries([...block.matchAll(/"([a-z_]+)": (True|False)/g)].map((m) => [m[1], m[2] === 'True']))
      expect(roleDefaults(role)).toEqual(fromPy)
    })
  }

  it('owner and admin have everything', () => {
    for (const r of ['owner', 'admin']) expect(Object.values(roleDefaults(r)).every(Boolean)).toBe(true)
  })
})

describe('route table covers every Flutter route', () => {
  // Snapshot of every path in the original Flutter app_router.dart (old app retired).
  const flutterPaths = new Set<string>((JSON.parse(read('web/src/auth/flutterRoutes.json')) as string[]))
  const ours = new Set([...ROUTES.map((r) => r.path), ...Object.keys(ALIASES)])

  it('no Flutter route is missing', () => {
    expect([...flutterPaths].filter((p) => !ours.has(p))).toEqual([])
  })

  it('no duplicate paths', () => {
    expect(ROUTES.length).toBe(new Set(ROUTES.map((r) => r.path)).size)
  })
})
