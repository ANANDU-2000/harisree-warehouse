import { describe, expect, it } from 'vitest'
import { resolveRedirect } from './routeAccess'

const owner = { signedIn: true, isStaff: false, canManageUsers: true, canPurchaseEdit: true }
const manager = { signedIn: true, isStaff: false, canManageUsers: true, canPurchaseEdit: true }
const staff = { signedIn: true, isStaff: true, canManageUsers: false, canPurchaseEdit: false }
const anon = { signedIn: false, isStaff: true, canManageUsers: false, canPurchaseEdit: false }

describe('resolveRedirect (app_router.dart parity)', () => {
  it('signed-out users only reach public routes', () => {
    expect(resolveRedirect('/home', anon)).toBe('/login')
    expect(resolveRedirect('/login', anon)).toBeNull()
    expect(resolveRedirect('/scan/abc', anon)).toBeNull()
  })
  it('signed-in users skip login', () => {
    expect(resolveRedirect('/login', owner)).toBe('/home')
    expect(resolveRedirect('/splash', staff)).toBe('/staff/home')
  })
  it('owners cannot open staff shell', () => {
    expect(resolveRedirect('/staff/home', owner)).toBe('/home')
  })
  it('staff can open the assistant', () => { expect(resolveRedirect('/assistant', staff)).toBeNull() })
  it('staff are moved from owner tabs to staff tabs', () => {
    expect(resolveRedirect('/home', staff)).toBe('/staff/home')
    expect(resolveRedirect('/stock', staff)).toBe('/staff/stock')
    expect(resolveRedirect('/search', staff)).toBe('/staff/search')
    expect(resolveRedirect('/purchase', staff)).toBe('/staff/home')
  })
  it('staff blocked routes', () => {
    expect(resolveRedirect('/contacts', staff)).toBe('/staff/home')
    expect(resolveRedirect('/catalog', staff)).toBe('/staff/home')
    expect(resolveRedirect('/stock/opening-setup', staff)).toBe('/staff/stock')
    expect(resolveRedirect('/stock/low-stock', staff)).toBe('/staff/stock')
    expect(resolveRedirect('/purchase/detail/1', staff)).toBeNull()
  })
  it('staff allowed operational routes', () => {
    for (const p of ['/purchase/new', '/barcode/scan', '/catalog/item/1', '/stock/5/history', '/operations/checklist', '/notifications'])
      expect(resolveRedirect(p, staff)).toBeNull()
  })
  it('redesign: staff blocked from reports and owner settings', () => {
    expect(resolveRedirect('/reports', staff)).toBe('/staff/home')
    expect(resolveRedirect('/reports/item/1', staff)).toBe('/staff/home')
    expect(resolveRedirect('/settings/backup', staff)).toBe('/staff/home')
    expect(resolveRedirect('/settings/users', staff)).toBe('/settings')
    expect(resolveRedirect('/settings', staff)).toBeNull()
    expect(resolveRedirect('/settings/help', staff)).toBeNull()
  })
  it('redesign: edit without purchase_edit opens detail', () => {
    expect(resolveRedirect('/purchase/edit/abc', staff)).toBe('/purchase/detail/abc')
    expect(resolveRedirect('/purchase/edit/abc', owner)).toBeNull()
  })
  it('user management needs user_manage', () => {
    expect(resolveRedirect('/settings/users', manager)).toBeNull()
    expect(resolveRedirect('/settings/users', owner)).toBeNull()
  })
})
