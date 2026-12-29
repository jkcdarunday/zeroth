import { throughProxy } from './webOnly'
import { existsSync, readFileSync } from 'node:fs'
import http from 'node:http'
import tls from 'node:tls'
import type { Settings } from '../shared/types'

let back: (() => void) | undefined, usual: string[] | undefined

/** Certificates and the proxy for requests of the app itself: model servers, MCP servers, lists of plugins. */
export function applyWeb({ certificates, proxy }: Pick<Settings, 'certificates' | 'proxy'>) {
  try {
    if (certificates.trim() || usual) {
      usual ??= tls.getCACertificates('default')
      const file = certificates.trim(), own = file && existsSync(file) ? readFileSync(file, 'utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [] : []
      tls.setDefaultCACertificates([...usual, ...own])
    }
    back?.()
    back = undefined
    const at = proxy.trim()
    throughProxy(!!at)
    const set = (http as unknown as { setGlobalProxyFromEnv?(env: Record<string, string>): () => void }).setGlobalProxyFromEnv
    if (at && set) back = set({ http_proxy: at, https_proxy: at, no_proxy: process.env.no_proxy ?? process.env.NO_PROXY ?? 'localhost,127.0.0.1,::1' })
  } catch (e) { console.error('certificates or proxy', (e as Error).message) }
}
