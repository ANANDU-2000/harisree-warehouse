/** Port of settings_page.dart (/settings owner, /staff/settings staff): category hub. */
import { useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Bell, Package, Receipt, Settings as Cog, Users, HelpCircle, BarChart3, Sparkles } from '@/ui/icons'
import { useBreakpoint } from '@/ui/useBreakpoint'
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useIsStaff, useSession } from '@/auth/session'
import { feedback, isMuted, setMuted, setSoundLevel, setVibrate, soundLevel, vibrateOn, type SoundLevel } from '@/lib/feedback'
import { setTipsAloud, tipsAloud } from '@/features/advisor/AdvisorHost'
import { setTipsOn, tipsOn } from '@/features/advisor/tips'
import { currentPushEndpoint, disablePush, enablePush, pushSupported } from '@/lib/push'
import { Button, PageHeader, confirm, toast, play, setSoundOn, soundOn } from '@/ui'
import { useWaiting } from '@/features/connect/waiting'
import { Group, NavRow as Nav, SwitchRow, Words } from './parts'
import { BackBtn } from '@/features/contacts/BackBtn'

const CATS = ['Account', 'AI and guide', 'Business', 'Notifications', 'Workspace', 'Data', 'System', 'Troubleshooting'] as const
type Cat = (typeof CATS)[number]
export function settingsCategoriesFor(isStaff: boolean, isOwnerOrAdmin: boolean): Cat[] {
  return CATS.filter((c) => !(c === 'Workspace' && isStaff) && !(c === 'System' && !isOwnerOrAdmin))
}
export const NOTIF_KINDS: [string, string][] = [['low_stock', 'Low stock alerts'], ['delivery', 'Delivery updates'], ['stock_variance', 'Stock variance'], ['staff_alert', 'Staff requests & reorder'], ['opening_stock', 'Opening stock reminders'], ['physical_reminder', 'Evening physical count']]
const KEY = 'hx.notifKinds'
const loadKinds = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return Array.isArray(v) ? v : NOTIF_KINDS.map(([k]) => k) } catch { return NOTIF_KINDS.map(([k]) => k) } }

export default function SettingsPage() {
  const { business, profile, signOut } = useSession()
  const staffRole = useIsStaff()
  const role = (business?.role ?? '').toLowerCase()
  const isOwner = role === 'owner' || !!profile?.is_super_admin
  const isOwnerOrAdmin = isOwner || role === 'admin'
  const canUsers = !!business?.permissions?.user_manage || isOwnerOrAdmin
  const waiting = useWaiting().data?.length ?? 0
  const nav = useNavigate()
  const qc = useQueryClient()
  const cats = settingsCategoriesFor(staffRole, isOwnerOrAdmin)
  const wide = useBreakpoint() !== 'phone'
  const [part, setPart] = useSearchParams() // the open section is in the address, so the one Back button (and the phone's own) closes it
  const picked = cats.find((c) => c === part.get('part')) ?? null
  const setCat = (c: Cat) => setPart({ part: c }, { replace: wide })
  const cat: Cat | null = picked ?? (wide ? 'Account' : null)
  const [kinds, setKinds] = useState<string[]>(loadKinds)
  const [pushOn, setPushOn] = useState(false)
  const [pushBusy, setPushBusy] = useState(false)
  useEffect(() => { void currentPushEndpoint().then((e) => setPushOn(!!e)) }, [])
  const togglePush = async (on: boolean) => {
    setPushBusy(true)
    try {
      if (on) { await enablePush(business?.id ?? ''); setPushOn(true); toast.success('Phone alerts are on') } else { await disablePush(); setPushOn(false); toast.success('Phone alerts are off') }
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not change phone alerts') } finally { setPushBusy(false) }
  }
  const [optIn, setOptIn] = useState(() => localStorage.getItem('hx.notifOptIn') === '1')
  const toggleKind = (k: string) => setKinds((cur) => { const n = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]; localStorage.setItem(KEY, JSON.stringify(n)); return n })
  const home = staffRole ? '/staff' : ''

  let body: ReactNode
  switch (cat) {
    case 'Account':
      body = (
        <Group title="Account">
          <SwitchRow title="Button sounds" sub="A soft sound when something is saved" data-testid="ui-sound-toggle" defaultChecked={soundOn()} onChange={(e) => { setSoundOn(e.target.checked); if (e.target.checked) play('success') }} />
          <div className="flex min-h-16 flex-wrap items-center gap-3 px-4 py-3"><Words title="Signed in" sub={<span className="break-all">{profile?.email ?? business?.name}</span>} /><Button variant="secondary" className="!text-error" onClick={async () => { if (await confirm({ title: 'Sign out?', message: 'You will need to sign in again.', confirmLabel: 'Sign out', danger: true })) { await signOut(); nav('/login') } }}>Sign out</Button></div>
        </Group>)
      break
    case 'AI and guide':
      body = (
        <Group title="AI and guide">
          {isOwner && <Nav to="/settings/connected-ai" title="Connected AI" sub="Use Harisree from Claude or ChatGPT" />}
          {isOwner && <Nav to="/waiting" title="Waiting for you" sub="What Claude or ChatGPT prepared" count={waiting} />}
          <Nav to="/settings/ai-usage" title={isOwner ? 'AI usage and keys' : 'AI usage'} sub={isOwner ? 'Keys, models, cost and limits' : isOwnerOrAdmin ? 'Minutes, cost and limits' : 'My minutes of live talk'} />
          <Nav to="/settings/learning" title="What the app learned" sub="Suppliers, prices, words, and how often it was right" />
          <Nav to="/settings/help" title="User guide" sub="Everything on one page, to read or to hear" />
        </Group>)
      break
    case 'Business':
      body = (
        <Group title="Business">
          <div className="flex min-h-16 items-center px-4 py-3"><Words title={business?.name ?? 'No business selected'} sub={`You are the ${role || 'user'} here`} /></div>
          <Nav to={staffRole ? '/settings/business?readonly=1' : '/settings/business'} title="Purchase order / business profile" sub={staffRole ? 'View GSTIN, address, phone (read-only)' : 'GSTIN, address, phone for purchase order PDFs'} />
          {isOwner && <Nav to="/settings/credentials" title="Connections" sub="WhatsApp for new orders, keys and tests" />}
          {canUsers && <Nav to="/settings/users" title="Users & roles" sub="Add, change the role, block, delete, new password" />}
          {canUsers && <Nav to="/home/activity" title="Everyone’s activity" sub="Who did what, and when" />}
        </Group>)
      break
    case 'Notifications':
      body = (
        <Group title="Notifications">
          <SwitchRow title="Local notifications" sub="Alert on this device for the kinds below" checked={optIn} onChange={(e) => { setOptIn(e.target.checked); localStorage.setItem('hx.notifOptIn', e.target.checked ? '1' : '0') }} />
          {optIn && NOTIF_KINDS.map(([k, l]) => <SwitchRow key={k} title={l} checked={kinds.includes(k)} onChange={() => toggleKind(k)} />)}
          <SwitchRow title="Sounds" sub="Beep on scan, save and new alerts" data-testid="sound-toggle" defaultChecked={!isMuted()} onChange={(e) => setMuted(!e.target.checked)} />
          <SoundExtras />
          <SwitchRow title="Show advice" sub="One short line on a page, from your own data" data-testid="tips-on" defaultChecked={tipsOn()} onChange={(e) => setTipsOn(e.target.checked)} />
          <SwitchRow title="Speak tips aloud" sub="Reads one short tip on a page, after your first touch" data-testid="tips-aloud" defaultChecked={tipsAloud()} onChange={(e) => setTipsAloud(e.target.checked)} />
          {pushSupported() && <SwitchRow title="Phone alerts (push)" sub="Low stock and delivery alerts even when the app is closed" data-testid="push-toggle" checked={pushOn} disabled={pushBusy} onChange={(e) => void togglePush(e.target.checked)} />}
          <Nav to="/notifications" title="Open notifications" />
        </Group>)
      break
    case 'Workspace':
      body = (
        <Group title="Workspace">
          <Nav to="/purchase/new" title="New purchase" /><Nav to="/purchase" title="Purchases" />
          <Nav to="/stock/low-stock" title="Reorder list" sub="Items flagged for reorder" />
          {isOwner && <Nav to="/stock/opening-setup" title="Opening stock setup" sub="Set initial stock and lock setup values" />}
          <Nav to="/contacts" title="Suppliers & brokers" sub="Contacts hub, categories, items, people" />
          <Nav to="/catalog/taxonomy" title="Categories & subcategories" sub="Quick add Rice, Oil, and sub-types for items" />
          <Nav to="/catalog" title="Item catalog" sub="Full category tree and item editor" />
        </Group>)
      break
    case 'Data':
      body = (
        <Group title="Data">
          <Nav to="/catalog/setup-reorder-levels" title="Set reorder levels" sub="Thresholds for low-stock alerts" />
          <Nav to="/catalog/missing-codes" title="Missing item codes" sub="Assign codes and print barcodes" />
          {!staffRole && <Nav to="/settings/backup" title="Export & Backup" />}
        </Group>)
      break
    case 'System':
      body = (
        <Group title="System">
          <Nav to="/settings/owner-dashboard" title="Owner command center" sub="Exceptions, stock, backup, staff tasks" />
          <Nav to="/staff/tasks-board" title="Staff tasks" sub="All assignments and pending work" />
        </Group>)
      break
    default:
      body = (
        <Group title="Troubleshooting">
          <button type="button" className="flex min-h-16 w-full items-center px-4 py-3 text-left active:bg-surface2" onClick={() => { void qc.invalidateQueries(); toast.info('Refreshing numbers...') }}><Words title="Refresh all stats" sub="Loads every number again from the server" /></button>
          <Nav to="/settings/help#fix" title="Something not working?" sub="Short answers in the user guide" />
          {isOwner && <Nav to="/settings/app-health" title="App health" sub="Problems, last backup and last update" />}
        </Group>)
  }
  const META: Record<Cat, [typeof Users, string]> = {
    'AI and guide': [Sparkles, 'AI cost, learning and user guide'], Account: [Users, 'Sign in, session and sign out'], Business: [Receipt, 'Business profile and users'], Notifications: [Bell, 'Alerts, sound and phone push'],
    Workspace: [Package, 'Purchases, stock and contacts'], Data: [BarChart3, 'Reorder levels, codes and backup'], System: [Cog, 'Owner centre and staff tasks'], Troubleshooting: [HelpCircle, 'Refresh and fix numbers'],
  }
  const list = (
    <div role="tablist" aria-label="Settings sections" aria-orientation="vertical" className="overflow-hidden rounded-2xl border border-border bg-card">
      {cats.map((c) => {
        const [Ico, sub] = META[c]
        return (
          <button key={c} role="tab" type="button" aria-selected={cat === c} data-testid={c === 'AI and guide' ? 'settings-learn' : undefined} onClick={() => setCat(c)}
            className={`flex min-h-[72px] w-full items-center gap-3 border-b border-border px-4 py-3 text-left last:border-0 active:bg-surface2 ${cat === c && wide ? 'bg-primary-soft' : ''}`}>
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface2 text-text"><Ico className="size-5" /></span>
            <span className="min-w-0 flex-1"><span className="block text-base leading-6 font-semibold text-text">{c}</span><span className="block text-[15px] leading-5 text-muted">{sub}</span></span>
            <ChevronRight className="size-5 shrink-0 text-muted" />
          </button>
        )
      })}
    </div>
  )
  const initial = (business?.name ?? '?').trim().charAt(0).toUpperCase()
  const profileCard = (
    <div className="mb-4 flex items-center gap-3">
      <span className="story-ring"><span className="grid size-16 place-items-center rounded-full border-[3px] border-card bg-surface2 text-2xl font-bold text-text">{initial}</span></span>
      <div className="min-w-0"><p className="truncate text-lg font-bold text-text">{business?.name ?? 'No business selected'}</p><p className="truncate text-[15px] leading-6 text-muted"><b className="font-semibold text-text capitalize">{role}</b>{profile?.email && <span className="block truncate">{profile.email}</span>}</p></div>
    </div>
  )
  const inDetail = !!picked || (wide && !!cat)
  return (
    <div data-testid="settings-page" className="pb-24">
      <PageHeader title={picked && !wide ? picked : 'Settings'} back={picked && !wide ? null : <BackBtn to={`${home}/home`.replace('//', '/')} />} />
      {wide ? (
        <div className="mx-auto grid max-w-5xl grid-cols-[300px_minmax(0,1fr)] items-start gap-6 desktop:grid-cols-[340px_minmax(0,1fr)]">
          <div>{profileCard}{list}</div>
          <div>{body}</div>
        </div>
      ) : inDetail ? <div className="[&_section:first-child>h2]:hidden">{body}</div> : <>{profileCard}{list}</>}
    </div>
  )
}

/** Vibration switch + volume (low / medium / high) with a test beep. */
function SoundExtras() {
  const [vib, setVib] = useState(vibrateOn())
  const [lvl, setLvl] = useState<SoundLevel>(soundLevel())
  return (
    <>
      <SwitchRow title="Vibration" sub="Short buzz on scan, save and alerts (phones)" data-testid="vibrate-toggle" checked={vib} onChange={(e) => { setVib(e.target.checked); setVibrate(e.target.checked); if (e.target.checked) feedback('success') }} />
      <div className="flex min-h-16 flex-wrap items-center gap-2 px-4 py-2.5" role="group" aria-label="Sound volume">
        <span className="flex-1 text-base font-semibold whitespace-nowrap">Volume</span>
        {(['low', 'medium', 'high'] as const).map((l) => (
          <button key={l} type="button" aria-pressed={lvl === l} onClick={() => { setLvl(l); setSoundLevel(l); feedback('success') }}
            className={`min-h-11 shrink-0 rounded-full border px-3.5 text-[15px] font-semibold capitalize ${lvl === l ? 'border-primary bg-primary-soft text-primary' : 'border-border text-body'}`}>{l}</button>
        ))}
      </div>
    </>
  )
}
