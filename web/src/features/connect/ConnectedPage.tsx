/** /settings/connected-ai: use Harisree from Claude or ChatGPT. The switch, the address, how to connect, and what is connected. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { api, bizPath } from '@/api/client'
import { useSession } from '@/auth/session'
import { BackBtn } from '@/features/contacts/BackBtn'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, EmptyState, ErrorState, ListCard, PageHeader, RowText, SkeletonList, confirm, formatDateTime, toast } from '@/ui'

interface Tool { id: string; name: string; connected_at: string; looked_at: string | null; last_used_at: string | null; today: number }
interface Overview { on: boolean; address: string; questions_per_hour: number; tools: Tool[]; unfinished?: { name: string; at: string } | null }

/** A small picture of the button to press, as it looks there. */
const Pic = ({ children, wide }: { children: ReactNode; wide?: boolean }) => (
  <span aria-hidden className={`mt-2 flex min-h-11 max-w-full flex-wrap items-center gap-2 rounded-xl border border-border bg-surface2 px-3 py-2 text-[15px] font-semibold text-text ${wide ? 'w-full' : 'w-fit'}`}>{children}</span>
)
const Key = ({ children }: { children: ReactNode }) => <span className="rounded-lg border border-border bg-card px-2.5 py-1">{children}</span>

function Steps({ title, note, testid, steps }: { title: string; note: string; testid: string; steps: [string, ReactNode][] }) {
  return (
    <details className="group rounded-2xl border border-border bg-card" data-testid={testid}>
      <summary className="flex min-h-16 cursor-pointer items-center justify-between gap-3 px-4 py-3">
        <span><span className="block text-[17px] font-bold text-text">{title}</span><span className="block text-[15px] text-body">{note}</span></span>
        <span className="shrink-0 text-[15px] font-semibold text-link"><span className="group-open:hidden">Show steps</span><span className="hidden group-open:inline">Hide</span></span>
      </summary>
      <ol className="grid gap-4 border-t border-border p-4">
        {steps.map(([words, pic], i) => (
          <li key={words} className="flex gap-3"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-[15px] font-bold text-white">{i + 1}</span><div className="min-w-0 flex-1 text-base leading-6 text-text">{words}{pic}</div></li>
        ))}
      </ol>
    </details>
  )
}

const CLAUDE: [string, ReactNode][] = [
  ['On claude.ai open Settings, then Connectors.', <Pic><Key>Settings</Key> › <Key>Connectors</Key></Pic>],
  ['Press Add, then “Add custom connector”.', <Pic><Key>+ Add</Key> › <Key>Add custom connector</Key></Pic>],
  ['Paste the address. Press Continue, then Add. If it asks how to sign in, choose OAuth and “Automatic registration”.', <Pic wide><span className="min-w-0 flex-1 truncate font-normal text-muted">https://…/mcp</span><Key>Continue</Key></Pic>],
  ['Harisree opens. Sign in if it asks, then press Allow.', <Pic><Key>Do not allow</Key><span className="rounded-lg bg-primary px-2.5 py-1 text-white">Allow</span></Pic>],
  ['In every new chat press +, then Connectors, and turn Harisree on. Now ask: “What stock is low?”', <Pic><Key>+</Key> › <Key>Connectors</Key> › <Key>Harisree</Key></Pic>],
  ['For a bill: add the photo and write “Prepare this bill in Harisree”.', null],
]
const CHATGPT: [string, ReactNode][] = [
  ['In Chrome, on chatgpt.com, open Plugins and press Add, then “Add custom MCP server”.', <Pic><Key>Add</Key> › <Key>Add custom MCP server</Key></Pic>],
  ['Write the name Harisree and paste the address.', <Pic wide><Key>Harisree</Key><span className="min-w-0 flex-1 truncate font-normal text-muted">https://…/mcp</span></Pic>],
  ['Tick “I understand and want to continue”. Press “Create as a plugin”.', <Pic><Key>Create as a plugin</Key></Pic>],
  ['Harisree opens in a small window. Stay in that window: sign in if it asks, then press Allow.', <Pic><Key>Do not allow</Key><span className="rounded-lg bg-primary px-2.5 py-1 text-white">Allow</span></Pic>],
  ['If it says “Missing OAuth callback data”, close that window and press Connect again on chatgpt.com, in the same browser.', <Pic><Key>Connect</Key></Pic>],
  ['Start a new chat. Type @, choose Harisree, then ask. Do this in every message, or ChatGPT does not see Harisree.', <Pic><Key>@Harisree</Key> what stock is low?</Pic>],
  ['For a bill: add the photo, choose @Harisree and write “Prepare this bill”.', <Pic><Key>@Harisree</Key> prepare this bill</Pic>],
]

/** What to ask any AI, so its answer can be read here. */
const REQUEST = `Read this bill. Write only:
Supplier, Broker, Bill number, Date (day/month/year), Total.
Then one line for each item: name, kg in one bag, how many, unit (bag, kg, box, tin or piece), purchase rate, per kg or per bag, selling rate.
Write ? for anything you cannot read. Do not guess.`

/** How far a connection came. */
const stage = (t: Tool) => (t.last_used_at ? `Last used ${formatDateTime(t.last_used_at)}. ${t.today} ${t.today === 1 ? 'question' : 'questions'} today`
  : t.looked_at ? `It found Harisree ${formatDateTime(t.looked_at)}, but has not asked anything yet` : 'You allowed it, but it has not asked anything yet')

export default function ConnectedPage() {
  const bid = useSession((s) => s.business?.id ?? '')
  const owner = useSession((s) => (s.business?.role ?? '').toLowerCase() === 'owner')
  const qc = useQueryClient()
  const key = ['connected-ai', bid]
  const q = useQuery({ queryKey: key, enabled: !!bid && owner, queryFn: ({ signal }) => api<Overview>(bizPath(bid, '/connected-ai'), { signal }) })
  const d = q.data
  const fail = (e: unknown) => toast.error(friendlyApiError(e))
  const turn = useMutation({ mutationFn: (on: boolean) => api(bizPath(bid, '/connected-ai'), { method: 'PUT', body: { on } }), onSuccess: () => qc.invalidateQueries({ queryKey: key }), onError: fail })
  const cut = useMutation({ mutationFn: (id: string) => api(bizPath(bid, `/connected-ai/${id}`), { method: 'DELETE' }), onSuccess: () => { toast.success('Disconnected'); return qc.invalidateQueries({ queryKey: key }) }, onError: fail })
  const copy = async () => { try { await navigator.clipboard.writeText(d!.address); toast.success('Address copied') } catch { toast.error('Could not copy. Hold the address to copy it.') } }
  const copyRequest = async () => { try { await navigator.clipboard.writeText(REQUEST); toast.success('Copied. Paste it in the AI, with the photo.') } catch { toast.error('Could not copy.') } }
  const header = <PageHeader title="Connected AI" back={<BackBtn to="/settings" />} />
  if (!owner) return <div className="mx-auto max-w-3xl">{header}<EmptyState title="Only the owner sees this" message="The owner can connect Claude or ChatGPT to Harisree." /></div>
  return (
    <div data-testid="connected-page" className="mx-auto grid max-w-3xl gap-4 pb-10">
      {header}
      {q.isError ? <ErrorState message={friendlyApiError(q.error)} onRetry={() => void q.refetch()} /> : !d ? <SkeletonList rows={4} /> : (
        <>
          <Card className="grid gap-3 p-4" data-testid="connected-switch">
            <label className="flex min-h-12 items-center justify-between gap-4 text-[17px] font-bold text-text">Let Claude and ChatGPT use Harisree
              <input type="checkbox" role="switch" className="switch" checked={turn.isPending ? turn.variables : d.on} disabled={turn.isPending} onChange={(e) => turn.mutate(e.target.checked)} />
            </label>
            <p className="text-base leading-6 text-body">Ask about stock and purchases there, or let it prepare a purchase. It can never save: you tap Save here.</p>
            <p className="rounded-xl bg-primary-soft px-3 py-2.5 text-[15px] leading-6 text-text">Every answer goes to the servers of that company. It includes rates and supplier names. Phone numbers go only when you ask for that person.</p>
          </Card>
          <Card className="grid gap-2 p-4" data-testid="connected-address">
            <p className="text-[15px] font-semibold text-body">Address of Harisree</p>
            <div className="flex flex-wrap items-center gap-2"><code className="min-w-0 flex-1 rounded-xl bg-surface2 px-3 py-3 text-[15px] break-all text-text select-all">{d.address}</code><Button onClick={() => void copy()}>Copy</Button></div>
          </Card>
          <Steps title="Claude" note="Every plan. Computer and phone." testid="steps-claude" steps={CLAUDE} />
          <Steps title="ChatGPT" note="In Chrome, at chatgpt.com, not in the app. OpenAI promises it only for Business plans." testid="steps-chatgpt" steps={CHATGPT} />
          <Card className="grid gap-3 p-4" data-testid="any-ai">
            <h2 className="text-[17px] font-bold text-text">Gemini, or any AI without connecting</h2>
            <p className="text-base leading-6 text-body">Google lets only people in the US connect Gemini. For a bill, this way works with every AI and every plan:</p>
            <ol className="grid gap-3">
              {['Give the AI the photo of the bill, with this request.', 'Android: press Share under its answer and choose Harisree. iPhone or computer: press Copy, then “Paste text” here.', 'Harisree opens the filled form. Check it and press Save.'].map((words, i) => (
                <li key={words} className="flex gap-3"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-[15px] font-bold text-white">{i + 1}</span><span className="min-w-0 flex-1 text-base leading-6 text-text">{words}</span></li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-2"><Button onClick={() => void copyRequest()} data-testid="copy-request">Copy request</Button><Link to="/purchase/scan-draft" className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 font-semibold text-link">Paste text</Link></div>
            <p className="text-[15px] leading-6 text-body">Quicker still: share the photo or PDF itself from WhatsApp or Gallery to Harisree. For questions and reports, ask the Harisree Assistant. It uses Gemini.</p>
          </Card>
          <section>
            <h2 className="mb-1.5 text-[17px] font-bold text-text">Connected now</h2>
            {d.unfinished && <p role="status" data-testid="connected-unfinished" className="mb-2 rounded-2xl bg-warning-bg px-4 py-3 text-[15px] leading-6 text-text"><b>{d.unfinished.name} did not finish.</b> You pressed Allow at {formatDateTime(d.unfinished.at)}, but {d.unfinished.name} never came to collect its key. Start again from {d.unfinished.name}, in one browser, and stay in the window it opens.</p>}
            {d.tools.length === 0 ? <p className="rounded-2xl border border-border bg-card px-4 py-4 text-base text-body" data-testid="connected-none">Nothing is connected.</p> : (
              <ListCard>
                {d.tools.map((t) => (
                  <li key={t.id} data-testid="connected-row" className="flex items-center gap-3 px-4 py-3">
                    <RowText wrap title={t.name} sub={<>{stage(t)}{!t.last_used_at && <span className="mt-1 block font-semibold text-text" data-testid="connected-hint">{/chatgpt/i.test(t.name) ? 'In ChatGPT type @ and choose Harisree, in every message.' : 'In the chat press +, then Connectors, and turn Harisree on.'}</span>}</>} />
                    <Button variant="secondary" disabled={cut.isPending} onClick={() => void confirm({ title: `Disconnect ${t.name}?`, message: 'It stops at once. You can connect it again later.', confirmLabel: 'Disconnect' }).then((yes) => { if (yes) cut.mutate(t.id) })}>Disconnect</Button>
                  </li>
                ))}
              </ListCard>
            )}
          </section>
        </>
      )}
    </div>
  )
}
