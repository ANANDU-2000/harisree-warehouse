import { describe, expect, it } from 'vitest'
import { sharesOf } from './SharePie'

describe('parts of a whole', () => {
  it('keeps five and puts the rest under Others, adding up to the total', () => {
    const parts = sharesOf([60, 50, 40, 30, 20, 10, 5].map((value, i) => ({ label: `I${i}`, value })), 230)
    expect(parts.map((p) => p.label)).toEqual(['I0', 'I1', 'I2', 'I3', 'I4', 'Others'])
    expect(parts.reduce((n, p) => n + p.value, 0)).toBe(230)
    expect(new Set(parts.map((p) => p.fill)).size).toBe(6)
  })
  it('has no Others when nothing is left, and leaves empty parts out', () => {
    expect(sharesOf([{ label: 'A', value: 3 }, { label: 'B', value: 1 }, { label: 'C', value: 0 }], 4).map((p) => [p.label, p.share])).toEqual([['A', 75], ['B', 25]])
  })
})
