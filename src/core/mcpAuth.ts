import { NAME } from '../shared/brand'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'

import type { Vault } from './vault'

interface Saved { url: string; client?: OAuthClientInformationMixed; tokens?: OAuthTokens; redirect?: string }

/** Sign-ins for remote MCP servers, in a file only the user can read. */
export class AuthStore {
  private data?: Promise<Record<string, Saved>>
  constructor(private file: string, private vault?: Vault) {}
  private load = () => (this.data ??= readFile(this.file, 'utf8').then((s): Record<string, Saved> => JSON.parse(s.startsWith('sealed:') ? this.vault!.open(s.slice(7)) : s), (): Record<string, Saved> => ({})))

  async get(name: string, url: string): Promise<Saved> {
    const saved = (await this.load())[name]
    // Tokens belong to an address; a server that only shares the name must not get them.
    return saved?.url === url ? saved : { url }
  }
  async set(name: string, value: Saved | undefined) {
    const all = await this.load()
    if (value) all[name] = value
    else delete all[name]
    await mkdir(path.dirname(this.file), { recursive: true })
    await writeFile(`${this.file}.tmp`, this.vault ? `sealed:${this.vault.seal(JSON.stringify(all))}` : JSON.stringify(all), { mode: 0o600 })
    await rename(`${this.file}.tmp`, this.file)
  }
}

export class SignInNeeded extends Error { constructor() { super('This server needs you to sign in.') } }

/** Without `interactive`, only stored tokens are used, so nothing opens a browser unasked. */
export async function authProvider(store: AuthStore, name: string, url: string, interactive?: { redirect: string; state: string; open(url: string): void }, own: { clientId?: string; clientSecret?: string; scopes?: string } = {}): Promise<OAuthClientProvider> {
  const saved = await store.get(name, url)
  // Registered for one callback address; a new sign-in uses a new port and registers again.
  if (interactive && saved.redirect !== interactive.redirect) { saved.client = undefined; saved.redirect = interactive.redirect }
  let verifier = ''
  const redirect = interactive?.redirect ?? saved.redirect ?? 'http://127.0.0.1/callback'
  return {
    get redirectUrl() { return redirect },
    get clientMetadata() {
      return { client_name: NAME, redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: own.clientSecret ? 'client_secret_post' : 'none', ...(own.scopes ? { scope: own.scopes } : {}) }
    },
    state: () => interactive?.state ?? '',
    clientInformation: () => (own.clientId ? { client_id: own.clientId, client_secret: own.clientSecret } : saved.client),
    saveClientInformation: async (client) => { saved.client = client; await store.set(name, saved) },
    tokens: () => saved.tokens,
    saveTokens: async (tokens) => { saved.tokens = tokens; await store.set(name, saved) },
    redirectToAuthorization: (to) => {
      if (!interactive) throw new SignInNeeded()
      if (!/^https?:$/.test(to.protocol)) throw new Error('The server gave an unusable sign-in address.')
      interactive.open(to.href)
    },
    saveCodeVerifier: (v) => { verifier = v },
    codeVerifier: () => verifier,
    invalidateCredentials: async (scope) => {
      if (scope === 'all' || scope === 'client') saved.client = undefined
      if (scope === 'all' || scope === 'tokens') saved.tokens = undefined
      await store.set(name, saved)
    },
  }
}

/** Waits on a local port for the browser to come back from the sign-in page. */
export async function callbackServer(port = 0): Promise<{ redirect: string; state: string; code: Promise<string>; close(): void }> {
  const state = randomUUID()
  let resolve!: (code: string) => void, reject!: (e: Error) => void
  const code = new Promise<string>((a, b) => { resolve = a; reject = b })
  code.catch(() => {})
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) { res.statusCode = 404; return res.end() }
    const got = url.searchParams.get('code')
    res.setHeader('content-type', 'text/plain')
    res.end(got ? 'Signed in. You can close this page and go back to Zeroth.' : 'The sign-in did not work. Go back to Zeroth and try again.')
    if (got) resolve(got)
    else reject(new Error(url.searchParams.get('error_description') ?? url.searchParams.get('error') ?? 'The sign-in was refused.'))
  })
  await new Promise<void>((r, no) => { server.once('error', no); server.listen(port, '127.0.0.1', r) })
  const timer = setTimeout(() => reject(new Error('Nobody signed in within five minutes.')), 300_000)
  return {
    redirect: `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`, state, code,
    close() { clearTimeout(timer); server.close(); server.closeAllConnections() },
  }
}
