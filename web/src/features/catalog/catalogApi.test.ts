import { describe, expect, it } from 'vitest'
import { highlightParts, typeCountForCategory, typesForCategory } from './catalogApi'

describe('catalog helpers', () => {
  it('counts and filters types per category', () => {
    const idx = [{ category_id: 'a', name: 'x' }, { category_id: 'b' }, { category_id: 'a', name: 'y' }]
    expect(typeCountForCategory(idx, 'a')).toBe(2)
    expect(typeCountForCategory(idx, 'z')).toBe(0)
    expect(typesForCategory(idx, 'a').map((t) => t.name)).toEqual(['x', 'y'])
  })
  it('highlights every query word, case-insensitive, longest first', () => {
    expect(highlightParts('Basmati Rice', 'rice bas')).toEqual([{ text: 'Bas', hit: true }, { text: 'mati ', hit: false }, { text: 'Rice', hit: true }])
    expect(highlightParts('Dal', '')).toEqual([{ text: 'Dal', hit: false }])
    expect(highlightParts('A.B', '.')).toEqual([{ text: 'A', hit: false }, { text: '.', hit: true }, { text: 'B', hit: false }])
  })
})
