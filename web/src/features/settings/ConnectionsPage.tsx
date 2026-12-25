/** /settings/credentials, "Connections": the WhatsApp keys, who gets new orders, and who changed what. Only the owner. A saved key is never shown again. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, bizPath } from '@/api/client'
import { useSession } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, confirm, ErrorState, Input, PageHeader, SkeletonList, toast } from '@/ui'
import { OrderPeople } from './OrderPeople'
import { Fold, Group, NavRow } from './parts'

interface Data {
  keys: Record<'key' | 'phone_id' | 'secret', string | null>; ready: boolean; message_name: string; language: string; message_text: string
  report_address: string; report_word: string; people: { on: boolean }[]; history: { at: string; who: string; what: string }[]
}
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
const START = 'https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started'

export default function ConnectionsPage() {
  const bid = useSession((s) => s.business?.id ?? '')
  const owner = useSession((s) => s.business?.role?.toLowerCase() === 'owner')
  const q = useQuery({ queryKey: ['connections', bid], enabled: !!bid && owner, queryFn: ({ signal }) => api<Data>(bizPath(bid, '/connections'), { signal }) })
  const d = q.data
  return (
    <div data-testid="connections-page" className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 pb-10">
      <PageHeader title="Connections" back={<BackBtn to="/settings" />} />
      {!owner ? <Card className="p-4 text-body">Only the owner can see this page.</Card>
        : q.isError ? <ErrorState message={friendlyApiError(q.error)} onRetry={() => void q.refetch()} /> : !d ? <SkeletonList rows={5} /> : (
        <>
          <WhatsApp key={String(d.ready)} bid={bid} d={d} />
          {d.ready && <Group title="Who gets new orders"><OrderPeople bid={bid} /></Group>}
          <Group title="Other connections">
            <NavRow to="/settings/ai-usage" title="AI keys and models" sub="Google AI, and the spare companies" />
            <NavRow to="/settings/connected-ai" title="Connected AI" sub="Use Harisree from Claude or ChatGPT" />
          </Group>
          {d.history.length > 0 && (
            <Card className="px-4"><Fold title="Who changed what" testid="connections-history">
              <ul className="grid gap-2 text-[15px]">{d.history.map((h, i) => <li key={i}><b className="block text-text">{h.what}</b><span className="text-muted">{h.who}, {when(h.at)}</span></li>)}</ul>
            </Fold></Card>
          )}
        </>
      )}
    </div>
  )
}

const FIELDS = [
  ['key', 'Access key', 'From Meta: a permanent key of a system user'],
  ['phone_id', 'Phone number ID', 'Only digits. It is not the phone number'],
  ['secret', 'App secret', 'Shows if a message was delivered'],
] as const

function WhatsApp({ bid, d }: { bid: string; d: Data }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(!d.ready)
  const [v, setV] = useState({ key: '', phone_id: '', secret: '', message_name: d.message_name, language: d.language })
  const done = (x: Data) => { qc.setQueryData(['connections', bid], x); test.reset(); setV({ key: '', phone_id: '', secret: '', message_name: x.message_name, language: x.language }) }
  const save = useMutation({
    mutationFn: () => {
      const body = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x.trim()]).filter(([k, x]) => x && x !== d[k as 'language']))
      return api<Data>(bizPath(bid, '/connections/whatsapp'), { method: 'PUT', body })
    },
    onSuccess: (x) => { done(x); setOpen(false); toast.success('Saved') },
  })
  const forget = useMutation({ mutationFn: () => api<Data>(bizPath(bid, '/connections/whatsapp'), { method: 'DELETE' }), onSuccess: (x) => { done(x); toast.success('Keys removed') }, onError: (e) => toast.error(friendlyApiError(e)) })
  const test = useMutation({ mutationFn: (send: boolean) => api<{ ok: boolean; say: string }>(bizPath(bid, '/connections/whatsapp/test'), { method: 'POST', body: { send } }), onError: (e) => toast.error(friendlyApiError(e)) })
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); toast.success('Copied') } catch { toast.error('Could not copy. Hold the text to copy it.') } }
  const changed = Object.entries(v).some(([k, x]) => x.trim() && x.trim() !== d[k as 'language'])
  const show = (label: string, text: string) => (
    <div className="grid gap-1.5"><p className="text-[15px] font-semibold">{label}</p>
      <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 flex-1 rounded-xl bg-surface2 px-3 py-3 text-[15px] break-all text-text select-all">{text}</code><Button variant="secondary" aria-label={`Copy ${label}`} onClick={() => void copy(text)}>Copy</Button></div></div>
  )
  return (
    <Card className="grid gap-3 p-4" data-testid="whatsapp-keys">
      <h2 className="text-[17px] font-bold">WhatsApp</h2>
      <p className="text-[15px] leading-6 text-body">Sends every new order to your staff by itself, without prices. It needs a business account at Meta. Without it, the WhatsApp button on each bill works already.</p>
      <p className={`text-[15px] font-semibold ${d.ready ? 'text-success' : 'text-muted'}`} data-testid="whatsapp-state">{d.ready ? `Set. The key ends with ${d.keys.key}` : 'Not set up'}</p>
      {test.data && <p role="status" data-testid="whatsapp-test" className={`text-[15px] font-semibold ${test.data.ok ? 'text-success' : 'text-error'}`}>{test.data.say}</p>}
      {open ? (
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (changed) save.mutate() }}>
          {FIELDS.map(([k, label, hint]) => <Input key={k} label={label} hint={d.keys[k] ? `Set. Ends with ${d.keys[k]}. Fill in only to change it` : hint} type={k === 'phone_id' ? 'text' : 'password'} inputMode={k === 'phone_id' ? 'numeric' : undefined} autoComplete="off" spellCheck={false} value={v[k]} onChange={(e) => { setV({ ...v, [k]: e.target.value }); save.reset() }} />)}
          <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
            <Input label="Message name" autoComplete="off" spellCheck={false} value={v.message_name} onChange={(e) => { setV({ ...v, message_name: e.target.value }); save.reset() }} />
            <Input label="Language" autoComplete="off" spellCheck={false} value={v.language} onChange={(e) => { setV({ ...v, language: e.target.value }); save.reset() }} />
          </div>
          {save.isError && <p role="alert" className="text-[15px] font-semibold text-error">{friendlyApiError(save.error)}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={save.isPending} disabled={!changed}>Save</Button>
            {d.ready && <Button variant="secondary" onClick={() => { setOpen(false); save.reset() }}>Cancel</Button>}
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button loading={test.isPending && !test.variables} disabled={test.isPending} onClick={() => test.mutate(false)}>Test</Button>
          <Button variant="secondary" loading={test.isPending && test.variables} disabled={test.isPending} onClick={() => test.mutate(true)}>Send a test to me</Button>
          <Button variant="secondary" onClick={() => setOpen(true)}>Change</Button>
          <Button variant="secondary" loading={forget.isPending} onClick={async () => { if (await confirm({ title: 'Remove the WhatsApp keys?', message: 'New orders stop going out by themselves. The WhatsApp button on each bill still works.', confirmLabel: 'Remove', danger: true })) forget.mutate() }}>Remove</Button>
        </div>
      )}
      <div className="-mb-4 border-t border-border">
        <Fold title="What to do at Meta" testid="whatsapp-steps">
          <ol className="mb-3 grid list-decimal gap-2 pl-5 text-[15px] leading-6 text-body">
            <li><a className="font-semibold text-link" href={START} target="_blank" rel="noreferrer">Open Meta’s first steps</a>. Make a business app with WhatsApp and add a spare phone number.</li>
            <li>In WhatsApp Manager make a message: type Utility, language English, header Document, and the text below. Wait until it is approved.</li>
            <li>Copy the key, the phone number ID and the app secret, and save them here.</li>
            <li>In the app, WhatsApp, Configuration: paste the address and the word below, and switch on “messages”.</li>
            <li>Come back, press Test, then choose who gets new orders.</li>
          </ol>
          <div className="grid gap-3">{show('Message name', d.message_name)}{show('Message text', d.message_text)}{show('Address for reports', d.report_address)}{show('Word to check it', d.report_word)}</div>
        </Fold>
      </div>
    </Card>
  )
}
