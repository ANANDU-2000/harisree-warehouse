import { describe, expect, it } from 'vitest'
import { a4Grid, expandCopies, labelFileName } from './labelPdf'

describe('label pdf helpers', () => {
  it('fits labels on A4 like the Dart service (5mm margin, 2mm gap)', () => {
    expect(a4Grid('small')).toMatchObject({ cols: 6, rows: 24 })
    expect(a4Grid('medium')).toMatchObject({ cols: 3, rows: 10 })
    expect(a4Grid('large')).toMatchObject({ cols: 1, rows: 5 })
  })
  it('expands and clamps copies', () => {
    expect(expandCopies([{ code: 'A', name: 'a' }], 3)).toHaveLength(3)
    expect(expandCopies([{ code: 'A', name: 'a' }], 0)).toHaveLength(1)
    expect(expandCopies([{ code: 'A', name: 'a' }], 9999)).toHaveLength(500)
  })
  it('builds a safe file name', () => { expect(labelFileName('Rice 50KG!', new Date(2026, 11, 5))).toBe('label_Rice_50KG__20261205.pdf') })
})
