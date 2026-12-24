import { describe, expect, it } from 'vitest'
import { codeFromScan, isLabelToken } from './barcodeApi'
import { qrText } from './labelPdf'
import { labelLink } from './PrintPages'

const token = '0123456789abcdef0123456789abcdef'
describe('label QR', () => {
  it('reads the item from a new label link and leaves old codes alone', () => {
    expect(codeFromScan(`https://dc.example.ts.net/item/${token}`)).toBe(token)
    expect(codeFromScan(` https://x.in/scan/${token}/?a=1 `)).toBe(token)
    expect(codeFromScan('8901234567890')).toBe('8901234567890')
    expect(codeFromScan('https://example.com/other')).toBe('https://example.com/other')
    expect(isLabelToken(token)).toBe(true)
    expect(isLabelToken('ITM-0001')).toBe(false)
  })
  it('prints the server address first, then the https address in use, never a local one', () => {
    const at = (protocol: string, hostname: string) => ({ protocol, hostname, origin: `${protocol}//${hostname}` })
    expect(labelLink({ public_url: 'https://a.in/item/t', public_token: 't' }, at('http:', 'localhost'))).toBe('https://a.in/item/t')
    expect(labelLink({ public_token: 't' }, at('https:', 'dc.x.ts.net'))).toBe('https://dc.x.ts.net/item/t')
    for (const a of [at('http:', 'localhost'), at('https:', 'localhost'), at('https:', '192.168.1.5'), at('http:', 'dc.x.ts.net')]) expect(labelLink({ public_token: 't' }, a)).toBeUndefined()
  })
  it('keeps the short code on small labels', () => {
    const l = { code: 'ITM-1', name: 'x', link: 'https://a.in/item/t' }
    expect([qrText(l, 'small'), qrText(l, 'medium'), qrText({ code: 'ITM-1', name: 'x' }, 'large')]).toEqual(['ITM-1', 'https://a.in/item/t', 'ITM-1'])
  })
})
