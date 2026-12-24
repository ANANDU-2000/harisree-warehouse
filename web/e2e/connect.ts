/** Connects a pretend Claude, the way the real one does it. All calls go to one address, as the key belongs to that address. */
import { createHash } from 'node:crypto'
import { API, type Seeded } from './seed'

export const BACK = 'https://claude.ai/api/mcp/auth_callback'
export const VERIFIER = 'v'.repeat(64)
const challenge = createHash('sha256').update(VERIFIER).digest('base64url')

async function post<T>(url: string, body: BodyInit, head: Record<string, string> = {}): Promise<T> {
  const r = await fetch(url, { method: 'POST', body, headers: head })
  const text = await r.text()
  if (!r.ok) throw new Error(`${url} -> ${r.status} ${text}`)
  return JSON.parse(text) as T
}
const JSON_HEAD = { 'Content-Type': 'application/json' }

export async function register(base: string) {
  const { client_id } = await post<{ client_id: string }>(`${base}/oauth/register`, JSON.stringify({ redirect_uris: [BACK] }), JSON_HEAD)
  return { client_id, ask: { client_id, redirect_uri: BACK, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'st 1', resource: `${base}/mcp` } }
}
export const swap = (base: string, client_id: string, code: string) =>
  post<{ access_token: string }>(`${base}/oauth/token`, new URLSearchParams({ grant_type: 'authorization_code', client_id, code, redirect_uri: BACK, code_verifier: VERIFIER, resource: `${base}/mcp` }))

/** What Claude sends when it uses an action. */
export async function callTool(base: string, key: string, name: string, args: Record<string, unknown>) {
  const r = await post<{ result: { isError: boolean; content: { text: string }[] } }>(`${base}/mcp`, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }), { ...JSON_HEAD, Authorization: `Bearer ${key}` })
  return { bad: r.result.isError, text: r.result.content[0]!.text }
}

/** A connected Claude, without the pages. */
export async function connect(s: Seeded): Promise<string> {
  const own = { ...JSON_HEAD, Authorization: `Bearer ${s.owner.access}` }
  const url = `${API}/v1/businesses/${s.businessId}/connected-ai`
  await fetch(url, { method: 'PUT', headers: own, body: JSON.stringify({ on: true }) })
  const { client_id, ask } = await register(API)
  const { to } = await post<{ to: string }>(`${url}/allow`, JSON.stringify(ask), own)
  return (await swap(API, client_id, new URL(to).searchParams.get('code')!)).access_token
}
