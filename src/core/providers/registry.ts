import { FORMER, ID } from '../../shared/brand'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { API_VERSION, type ModelProvider, type ProviderExtension, type ProviderHost } from '../../extension-api'
import { getJson, streamLines } from '../../extension-api/http'
import { openaiChat } from '../../extension-api/openai'
import { ThinkSplitter, newCallId, parseArgs } from '../../extension-api/toolText'
import type { ExtensionInfo, ProviderConfig } from '../../shared/types'
import { wayTo } from '../ssh'
import { shellArgv } from '../tools/sandbox'
import { fetchFile } from './fetchFile'
import { hub } from './hub'
import { findProgram, runProgram } from './program'

interface Manifest { id: string; name: string; version: string; apiVersion: number; main: string; description?: string }

type Extras = ProviderConfig['request']
const keys = new Map<string, { key: string; at: number }>()
async function keyFrom(command: string): Promise<string> {
  const had = keys.get(command)
  if (had && Date.now() - had.at < 300_000) return had.key
  const [file, args] = shellArgv(command)
  const key = await new Promise<string>((ok, no) => execFile(file, args, { timeout: 30_000, windowsHide: true }, (e, out, err) => (e ? no(new Error(`The command for the key failed: ${err.trim().slice(-300) || e.message}`)) : ok(out.trim()))))
  if (!key) throw new Error('The command for the key printed nothing.')
  keys.set(command, { key, at: Date.now() })
  return key
}
/** What is set for one model counts more than what is set for its server. */
const SAMPLING = ['temperature', 'top_p', 'top_k', 'min_p', 'repeat_penalty']
/** Adds the user's own headers and options to a request of an extension. */
async function dress(init: RequestInit, x: Extras): Promise<RequestInit> {
  if (!x) return init
  const headers = new Headers(init.headers)
  for (const [k, v] of Object.entries(x.headers ?? {})) headers.set(k, v.replace(/\$\{(\w+)\}/g, (_, name: string) => process.env[name] ?? ''))
  if (x.keyCommand?.trim()) headers.set('authorization', `Bearer ${await keyFrom(x.keyCommand.trim())}`)
  let body = init.body
  if (x.body && typeof body === 'string') try { const o = JSON.parse(body); if (Array.isArray(o.messages)) body = JSON.stringify({ ...o, ...x.body, ...Object.fromEntries(SAMPLING.filter((k) => o[k] !== undefined).map((k) => [k, o[k]])) }) } catch {}
  return { ...init, headers, body }
}

/** What extensions get to know of the app around them. */
export interface Around { models: string; notes: string; contexts(providerId: string): Record<string, number>; drafts?(providerId: string): Record<string, string> }
const NOWHERE: Around = { models: path.join(tmpdir(), 'zeroth-models'), notes: tmpdir(), contexts: () => ({}) }

export function createHost(timeoutMs: number, extras?: Extras, around: Around = NOWHERE, id = '', via?: string): ProviderHost {
  const way = async (url: string) => (via ? wayTo(via, url) : url)
  const lines: ProviderHost['streamLines'] = async function* (url, init, signal) { yield* streamLines(await way(url), await dress(init, extras), signal, timeoutMs) }
  return {
    timeoutMs,
    streamLines: lines,
    reach: way,
    getJson: async (url, init = {}, ms) => getJson(await way(url), await dress(init, extras), ms),
    openaiChat: (options, req, signal) => openaiChat(options, req, signal, lines),
    parseArgs,
    newCallId,
    models: around.models,
    contexts: () => around.contexts(id), drafts: () => around.drafts?.(id) ?? {},
    which: findProgram,
    run: (file, args, env, onLine) => runProgram(around.notes, file, args, env, undefined, onLine),
    fetchFile, hub,
    thinkSplitter: () => new ThinkSplitter(),
  }
}

/** Extensions written before the app was renamed have the file under the earlier name. */
async function readManifest(root: string): Promise<string> {
  for (const name of FORMER) if (!existsSync(path.join(root, `${ID}.json`)) && existsSync(path.join(root, `${name}.json`))) return readFile(path.join(root, `${name}.json`), 'utf8')
  return readFile(path.join(root, `${ID}.json`), 'utf8')
}

/** Holds provider extensions and the live provider made from each configured server. */
export class ProviderRegistry {
  private extensions = new Map<string, ProviderExtension>()
  private infos = new Map<string, ExtensionInfo>()
  private live = new Map<string, { key: string; provider: ModelProvider }>()
  constructor(private around?: Around) {}

  register(ext: ProviderExtension, source: ExtensionInfo['source'] = 'builtin') {
    if (ext.apiVersion !== API_VERSION) throw new Error(`needs extension API ${ext.apiVersion}, but this version of Zeroth has ${API_VERSION}`)
    if (typeof ext.id !== 'string' || typeof ext.create !== 'function' || !Array.isArray(ext.options)) throw new Error('does not export a provider extension')
    if (this.extensions.has(ext.id)) throw new Error(`the id "${ext.id}" is already taken`)
    this.extensions.set(ext.id, ext)
    this.infos.set(ext.id, { id: ext.id, name: ext.name, description: ext.description, options: ext.options, source, enabled: true })
  }

  /**
   * Finds extensions in `<dir>/<name>/zeroth.json`. They run with full access to the computer, so
   * code is loaded only for ids the user enabled; the rest are merely listed.
   */
  async loadExternal(dir: string, enabled: string[]) {
    for (const name of await readdir(dir).catch(() => [])) {
      const root = path.join(dir, name)
      let manifest: Manifest
      try {
        manifest = JSON.parse(await readManifest(root))
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT' && (e as NodeJS.ErrnoException).code !== 'ENOTDIR') console.error(`extension ${name}: unreadable zeroth.json`, e)
        continue
      }
      const info: ExtensionInfo = {
        id: manifest.id, name: manifest.name, description: manifest.description, version: manifest.version,
        options: [], source: 'external', enabled: false, path: root,
      }
      if (this.infos.get(manifest.id)?.path === root && this.infos.get(manifest.id)!.enabled) continue
      if (this.infos.has(manifest.id) && this.infos.get(manifest.id)!.path !== root) {
        console.error(`extension ${name}: the id "${manifest.id}" is already taken`)
        continue
      }
      if (enabled.includes(manifest.id)) {
        info.enabled = true
        try {
          const main = path.resolve(root, manifest.main)
          if (!main.startsWith(root + path.sep)) throw new Error('"main" points outside the extension folder')
          const module = (await import(/* @vite-ignore */ pathToFileURL(main).href)) as { default: ProviderExtension }
          if (module.default?.id !== manifest.id) throw new Error('its id differs from zeroth.json')
          this.register(module.default, 'external')
          info.options = module.default.options
        } catch (e) {
          info.error = (e as Error).message
        }
      }
      this.infos.set(manifest.id, info)
    }
  }

  /** Its code stays in memory until the next start, but nothing uses it any more. */
  async forget(id: string) {
    if (this.infos.get(id)?.source !== 'external') return
    this.infos.delete(id); this.extensions.delete(id)
    const gone = [...this.live].filter(([, x]) => (JSON.parse(x.key) as [string])[0] === id)
    for (const [k] of gone) this.live.delete(k)
    await Promise.all(gone.map(([, x]) => this.disposeOne(x.provider)))
  }

  /** Those that know a server of theirs when they see one. */
  recognizers = () => [...this.extensions.values()].flatMap((e) => (e.recognize ? [{ id: e.id, name: e.name, recognize: e.recognize.bind(e) }] : []))
  list = (): ExtensionInfo[] => [...this.infos.values()]

  /** Reuses the instance until its settings change, since an extension may hold a loaded model. */
  get(config: ProviderConfig, timeoutMs: number): ModelProvider {
    const key = JSON.stringify([config.kind, config.options, config.request, config.via, timeoutMs])
    const current = this.live.get(config.id)
    if (current?.key === key) return current.provider
    const ext = this.extensions.get(config.kind)
    if (!ext) {
      const info = this.infos.get(config.kind)
      throw new Error(info?.error ? `The ${info.name} extension failed to load: ${info.error}` : `The "${config.kind}" extension is not installed or not enabled.`)
    }
    const defaults = Object.fromEntries(ext.options.map((o) => [o.key, o.default]))
    const provider = ext.create({ ...defaults, ...config.options }, createHost(timeoutMs, config.request, this.around, config.id, config.via))
    // The same address on two computers is two servers.
    if (config.via) provider.queueKey = `${config.via} ${provider.queueKey ?? config.id}`
    this.live.set(config.id, { key, provider })
    if (current) void this.disposeOne(current.provider)
    return provider
  }

  /** Drops instances of servers that were removed; call with [] on quit. */
  async retain(ids: string[]) {
    const gone = [...this.live].filter(([id]) => !ids.includes(id))
    for (const [id] of gone) this.live.delete(id)
    await Promise.all(gone.map(([, x]) => this.disposeOne(x.provider)))
  }
  private async disposeOne(p: ModelProvider) {
    try { await p.dispose?.() } catch (e) { console.error('provider dispose failed', e) }
  }
}
