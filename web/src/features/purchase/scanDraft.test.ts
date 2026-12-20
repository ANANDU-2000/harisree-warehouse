import { describe, expect, it } from 'vitest'
import { bestMatch, nameScore } from './scanDraft'

const cat = [
  { id: '1', name: 'Sona Masoori Rice 26kg' },
  { id: '2', name: 'Toor Dal' },
  { id: '3', name: 'Sunflower Oil Tin' },
  { id: '4', name: 'Sunflower Oil' },
]

describe('scan matching', () => {
  it('matches bill names to catalog items', () => {
    expect(bestMatch('Sona Masoori Rice', cat)?.id).toBe('1')
    expect(bestMatch('TOOR DAL', cat)?.id).toBe('2')
  })
  it('prefers the more exact (shorter) name on a tie', () => {
    expect(bestMatch('Sunflower Oil', cat)?.id).toBe('4')
  })
  it('returns null when nothing is close', () => {
    expect(bestMatch('Basmati Premium', cat)).toBeNull()
    expect(nameScore('', 'x')).toBe(0)
  })
})
