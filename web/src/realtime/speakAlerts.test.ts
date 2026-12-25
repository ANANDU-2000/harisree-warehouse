import { describe, expect, it } from 'vitest'
import { freshAlerts, type LiveAlerts } from './useAlertWatcher'
import { inOne } from './speakAlerts'

const say = (n: string) => ({ en: `${n} is finished.`, ml: `${n} തീർന്നു.` })
describe('spoken alerts', () => {
  it('two are said, the rest are counted', () => {
    expect(inOne([say('Sugar')], 'en')).toBe('Sugar is finished.')
    expect(inOne(['A', 'B', 'C', 'D'].map(say), 'en')).toBe('A is finished. B is finished. And 2 more.')
    expect(inOne(['A', 'B', 'C'].map(say), 'ml')).toContain('ഇനിയും 1')
  })
  it('one item is one line, also when it is in both lists', () => {
    const d: LiveAlerts = {
      low_stock: { count: 1, out_of_stock: 1, items: [{ id: 'i', name: 'Sugar', current_stock: 0, reorder_level: 5, unit: 'bag', out: true }] },
      notifications: [
        { id: '1', kind: 'low_stock', title: 'Out of stock: Sugar', body: null, priority: 'high', action_route: null, related_item_id: 'i', say: say('Sugar') },
        { id: '2', kind: 'count_mismatch', title: '40 bags sold or missing: Sugar', body: null, priority: 'high', action_route: null, related_item_id: 'i', say: say('Sugar 40') },
        { id: '3', kind: 'staff_message', title: 'Anil: finished', body: null, priority: 'high', action_route: null, related_item_id: 'i', say: say('Anil') },
      ],
    }
    const r = freshAlerts(d, new Set())
    expect(r.lines).toEqual(['Sugar is out of stock', 'Anil: finished'])
    expect(r.says.map((s) => s.en)).toEqual(['Sugar is finished.', 'Anil is finished.'])
    expect(freshAlerts(d, new Set(r.keys))).toMatchObject({ lines: [], says: [] })
  })
})
