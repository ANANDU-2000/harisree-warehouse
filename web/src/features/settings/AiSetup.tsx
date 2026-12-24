/** The owner's AI keys and models. A saved key is never shown again, only its last four letters. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, bizPath } from '@/api/client'
import { friendlyApiError } from '@/lib/friendlyApiError'
import { Button, Card, confirm, ErrorState, Input, Select, SkeletonList, toast } from '@/ui'

type Company = 'gemini' | 'groq' | 'openrouter'
type Part = 'live' | 'answers' | 'photo' | 'speech' | 'voice'
interface Key { name: Company; set: 'here' | 'server' | null; last4: string | null }
interface Setup { keys: Key[]; models: { part: Part; now: string; usual: string; choices: string[] }[] }
interface Try { part: Part; ok: boolean; why: string | null }

const COMPANY: Record<Company, { name: string; use: string; get: string }> = {
  gemini: { name: 'Google AI', use: 'Needed. Live talk, answers, photos and speech.', get: 'https://aistudio.google.com/apikey' },
  groq: { name: 'Groq', use: 'Spare. Answers when Google is slow.', get: 'https://console.groq.com/keys' },
  openrouter: { name: 'OpenRouter', use: 'Spare. Answers when the others fail.', get: 'https://openrouter.ai/keys' },
}
const PART: Record<Part, string> = { live: 'Live talk', answers: 'Answers', photo: 'Photo reading', speech: 'Speech', voice: 'Live talk voice' }

export function AiSetup({ bid }: { bid: string }) {
  const qc = useQueryClient()
  const at = ['ai-setup', bid]
  const q = useQuery({ queryKey: at, enabled: !!bid, queryFn: ({ signal }) => api<Setup>(bizPath(bid, '/ai-setup'), { signal }) })
  const put = (s: Setup) => qc.setQueryData(at, s)
  const test = useMutation({ mutationFn: () => api<Try[]>(bizPath(bid, '/ai-setup/test'), { method: 'POST' }), onError: (e) => toast.error(friendlyApiError(e)) })
  if (q.isError) return <ErrorState message={friendlyApiError(q.error)} onRetry={() => void q.refetch()} />
  if (!q.data) return <SkeletonList rows={2} />
  const google = q.data.keys.find((k) => k.name === 'gemini')!
  const changed = (s: Setup) => { put(s); test.reset() }
  return (
    <Card className="grid gap-3 p-4" data-testid="ai-keys">
      <h2 className="text-[17px] font-bold">AI keys</h2>
      <KeyRow bid={bid} k={google} done={(s, saved) => { changed(s); if (saved) test.mutate() }} />
      {google.set && (
        <div className="grid gap-2">
          <Button variant="secondary" loading={test.isPending} onClick={() => test.mutate()} className="justify-self-start">Test all</Button>
          {test.data && (
            <ul className="grid gap-1.5 text-[15px]" data-testid="ai-test">
              {test.data.map((t) => <li key={t.part}><b className={t.ok ? 'text-success' : 'text-error'}>{PART[t.part]}: {t.ok ? 'works' : 'does not work'}</b>{t.why && <span className="block text-body">{t.why}</span>}</li>)}
            </ul>
          )}
        </div>
      )}
      <details className="border-t border-border pt-3" data-testid="ai-models">
        <summary className="min-h-11 cursor-pointer text-[15px] font-semibold text-primary">Models</summary>
        <Models key={JSON.stringify(q.data.models.map((m) => m.now))} bid={bid} models={q.data.models} done={changed} />
      </details>
      <details className="border-t border-border pt-3" data-testid="ai-spare">
        <summary className="min-h-11 cursor-pointer text-[15px] font-semibold text-primary">Spare companies</summary>
        <div className="grid gap-4 pt-1">{q.data.keys.filter((k) => k.name !== 'gemini').map((k) => <KeyRow key={k.name} bid={bid} k={k} done={changed} />)}</div>
      </details>
    </Card>
  )
}

function KeyRow({ bid, k, done }: { bid: string; k: Key; done: (s: Setup, saved?: boolean) => void }) {
  const c = COMPANY[k.name]
  const [open, setOpen] = useState(!k.set && k.name === 'gemini')
  const [value, setValue] = useState('')
  const path = bizPath(bid, `/ai-setup/keys/${k.name}`)
  const save = useMutation({
    mutationFn: () => api<Setup>(path, { method: 'PUT', body: { value: value.trim() } }),
    onSuccess: (s) => { setValue(''); setOpen(false); toast.success('Key saved'); done(s, true) },
  })
  const remove = useMutation({ mutationFn: () => api<Setup>(path, { method: 'DELETE' }), onSuccess: (s) => { toast.success('Key removed'); done(s) }, onError: (e) => toast.error(friendlyApiError(e)) })
  return (
    <div className="grid gap-2" data-testid={`key-${k.name}`}>
      <p className="text-[15px]"><b className="text-text">{c.name}</b> <span className="text-body">{c.use}</span></p>
      <p className={`text-[15px] font-semibold ${k.set ? 'text-success' : 'text-muted'}`}>{k.set === 'here' ? `Set. Ends with ${k.last4}` : k.set ? 'Set on the server PC' : 'Not set'}</p>
      {open ? (
        <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); if (value.trim()) save.mutate() }}>
          <Input label={`${c.name} key`} type="password" autoComplete="off" spellCheck={false} value={value} onChange={(e) => { setValue(e.target.value); save.reset() }} error={save.isError ? friendlyApiError(save.error) : undefined} />
          <a href={c.get} target="_blank" rel="noreferrer" className="justify-self-start py-1 text-[15px] font-semibold text-primary">Get a key</a>
          <div className="flex gap-2">
            <Button type="submit" loading={save.isPending} disabled={!value.trim()}>Save key</Button>
            {k.set && <Button variant="secondary" onClick={() => { setOpen(false); setValue(''); save.reset() }}>Cancel</Button>}
          </div>
        </form>
      ) : (
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setOpen(true)}>{k.set ? 'Change' : 'Add'}</Button>
          {k.set === 'here' && <Button variant="secondary" loading={remove.isPending} onClick={() => void confirm({ title: `Remove the ${c.name} key?`, message: k.name === 'gemini' ? 'The assistant, live talk and photo reading stop, unless the server PC has a key.' : 'The assistant goes on with the other keys.', confirmLabel: 'Remove' }).then((ok) => { if (ok) remove.mutate() })}>Remove</Button>}
        </div>
      )}
    </div>
  )
}

function Models({ bid, models, done }: { bid: string; models: Setup['models']; done: (s: Setup) => void }) {
  const [pick, setPick] = useState(() => Object.fromEntries(models.map((m) => [m.part, m.now])))
  const save = useMutation({
    mutationFn: () => api<Setup>(bizPath(bid, '/ai-setup/models'), { method: 'PUT', body: pick }),
    onSuccess: (s) => { toast.success('Models saved'); done(s) },
    onError: (e) => toast.error(friendlyApiError(e)),
  })
  return (
    <form className="grid gap-3 pt-1" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
      <p className="text-[15px] text-body">The usual ones work well. A dearer model costs more than the estimate here shows.</p>
      {models.map((m) => (
        <Select key={m.part} label={PART[m.part]} value={pick[m.part]} onChange={(e) => setPick({ ...pick, [m.part]: e.target.value })} options={m.choices.map((c) => ({ value: c, label: c === m.usual ? `${c} (usual)` : c }))} />
      ))}
      <Button type="submit" loading={save.isPending} disabled={models.every((m) => pick[m.part] === m.now)} className="justify-self-start">Save models</Button>
    </form>
  )
}
