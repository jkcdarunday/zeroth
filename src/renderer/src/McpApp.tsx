import { Maximize2, Minimize2, PanelRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { McpAppView, ToolCall } from '../../shared/types'
import { api, isRemote } from './api'

export interface AppActions { /** Shows the view of a call in the side panel. */ onAside?(call: string): void; /** Those shown there. */ aside?: string[]; onText(text: string): void; onContext(name: string, text: string): void }

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
const context = (large: boolean) => ({
  theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  displayMode: large ? 'fullscreen' : 'inline', availableDisplayModes: ['inline', 'fullscreen'], platform: 'desktop',
  locale: navigator.language, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  styles: { variables: {
    '--color-background-primary': css('--bg'), '--color-background-secondary': css('--side'), '--color-background-tertiary': css('--raised'),
    '--color-text-primary': css('--text'), '--color-text-secondary': css('--dim'), '--color-border-primary': css('--line'),
    '--font-sans': css('--sans'), '--font-mono': css('--mono'),
  } },
})
const textOf = (content: unknown) => (Array.isArray(content) ? content : []).flatMap((c: { type?: string; text?: string }) => (c.type === 'text' && c.text ? [c.text] : [])).join('\n')

/** The interactive view of an MCP tool, after the MCP Apps extension. It sees its own server's tools and nothing else. */
export function McpApp({ threadId, call, app, actions, beside }: { /** In the side panel, which it fills. */ beside?: boolean; threadId: string; call: ToolCall; app: McpAppView; actions: AppActions }) {
  const [src, setSrc] = useState<string>()
  const [problem, setProblem] = useState<string>()
  const [height, setHeight] = useState(240)
  const [large, setLarge] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  // It runs in one place at a time.
  const moved = !beside && !!actions.aside?.includes(call.id)
  const ready = useRef(false)
  const latest = useRef(actions)
  latest.current = actions
  const post = (m: object) => frame.current?.contentWindow?.postMessage({ jsonrpc: '2.0', ...m }, '*')

  useEffect(() => {
    if (moved) return setSrc(undefined)
    if (isRemote) return setProblem('This view opens only on the computer that Zeroth runs on.')
    let live = true
    api.mcpAppPage(threadId, call.id).then((p) => api.showPage(p.html, p.csp)).then((s) => live && setSrc(s), (e: Error) => live && setProblem(e.message))
    return () => { live = false }
  }, [threadId, call.id, moved])

  useEffect(() => {
    const answer = async (method: string, p: any): Promise<unknown> => {
      switch (method) {
        case 'ui/initialize': return {
          protocolVersion: '2026-01-26', hostInfo: { name: 'zeroth', version: '0.1.0' }, hostContext: context(false),
          hostCapabilities: { openLinks: {}, serverTools: {}, serverResources: {}, logging: {}, message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} } },
        }
        case 'ping': return {}
        case 'tools/call': case 'resources/read': return api.mcpAppCall(threadId, call.id, method, p ?? {})
        case 'ui/open-link': {
          const url = String(p?.url)
          if (!/^https?:\/\//.test(url) || !confirm(`${app.server} wants to open this page:\n\n${url}`)) return { isError: true }
          window.open(url)
          return {}
        }
        // The user reads it and sends it, so a page cannot speak for them.
        case 'ui/message': { const text = textOf(p?.content); if (text) latest.current.onText(text.slice(0, 20_000)); return text ? {} : { isError: true } }
        case 'ui/update-model-context': {
          const text = [textOf(p?.content), p?.structuredContent && JSON.stringify(p.structuredContent, null, 2)].filter(Boolean).join('\n')
          latest.current.onContext(`${app.server} view`, text.slice(0, 50_000))
          return {}
        }
        case 'ui/request-display-mode': { const on = p?.mode === 'fullscreen'; setLarge(on); return { mode: on ? 'fullscreen' : 'inline' } }
      }
      throw Object.assign(new Error(`Not supported: ${method}`), { code: -32601 })
    }
    const hear = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow || e.data?.jsonrpc !== '2.0' || typeof e.data.method !== 'string') return
      const { id, method, params } = e.data
      if (id !== undefined) return void answer(method, params).then((result) => post({ id, result }), (err: Error & { code?: number }) => post({ id, error: { code: err.code ?? -32000, message: err.message } }))
      if (method === 'ui/notifications/initialized') {
        ready.current = true
        post({ method: 'ui/notifications/tool-input', params: { arguments: call.args.arguments ?? {} } })
        post({ method: 'ui/notifications/tool-result', params: app.result })
      }
      if (method === 'ui/notifications/size-changed' && params?.height > 0) setHeight(Math.min(900, Math.max(60, Math.ceil(params.height))))
      if (method === 'ui/notifications/request-teardown') setSrc(undefined)
    }
    window.addEventListener('message', hear)
    const themes = new MutationObserver(() => ready.current && post({ method: 'ui/notifications/host-context-changed', params: context(large) }))
    themes.observe(document.documentElement, { attributes: true })
    return () => { window.removeEventListener('message', hear); themes.disconnect() }
  }, [threadId, call, app, large])
  useEffect(() => { if (ready.current) post({ method: 'ui/notifications/host-context-changed', params: context(large) }) }, [large])

  return (
    <figure className={`mcp-app ${large ? 'large' : ''} ${beside ? 'beside' : ''}`} onKeyDown={(e) => { if (e.key === 'Escape') setLarge(false) }}>
      <figcaption><span className="grow">{app.tool} <small>from {app.server}</small></span>{!beside && actions.onAside && !isRemote && <button className="icon" aria-label="Show in the side panel" title="Show in the side panel" onClick={() => actions.onAside!(call.id)}><PanelRight /></button>}{src && <button className="icon" aria-label={large ? 'Make the view small' : 'Make the view large'} title={large ? 'Make the view small' : 'Make the view large'} onClick={() => setLarge(!large)}>{large ? <Minimize2 /> : <Maximize2 />}</button>}</figcaption>
      {moved ? <p className="none">Shown in the side panel.</p> : problem ? <p className="none">{problem}</p> : src && <iframe ref={frame} title={`${app.tool} from ${app.server}`} sandbox="allow-scripts allow-forms" src={src} style={large || beside ? undefined : { height }} />}
    </figure>
  )
}
