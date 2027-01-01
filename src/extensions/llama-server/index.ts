import type { ProviderExtension } from '../../extension-api'
import { OwnServer } from './own'

/** llama.cpp's server: the OpenAI API plus /props, which reports the real context size and vision. */
const extension: ProviderExtension = {
  apiVersion: 1,
  id: 'llama-server',
  name: 'llama-server',
  description: 'llama.cpp',
  options: [
    { key: 'run', label: 'Server', type: 'choice', default: 'connect', choices: [{ value: 'connect', label: 'Connect to a running one' }, { value: 'start', label: 'Started by Zeroth' }], note: 'One that Zeroth starts can switch between all models in a folder, and ends together with Zeroth' },
    { key: 'baseUrl', label: 'Address', type: 'url', default: 'http://127.0.0.1:8080', when: { key: 'run', is: 'connect' } },
    { key: 'apiKey', label: 'API key', type: 'secret', placeholder: 'Optional', when: { key: 'run', is: 'connect' } },
    { key: 'program', label: 'Program', type: 'text', placeholder: 'llama-server', note: 'Only needed when it is not found by itself', when: { key: 'run', is: 'start' } },
    { key: 'folder', label: 'Folder with models', type: 'text', placeholder: 'A folder of Zeroth', when: { key: 'run', is: 'start' } },
    { key: 'context', label: 'Context', type: 'number', default: 32768, note: 'Tokens, for models without a setting of their own', when: { key: 'run', is: 'start' } },
    { key: 'idle', label: 'Free the memory after', type: 'number', default: 15, note: 'Minutes without a request; 0 is never', when: { key: 'run', is: 'start' } },
    { key: 'args', label: 'More options', type: 'text', placeholder: '--gpu-layers 99 --flash-attn on', note: 'As for llama-server on the command line', when: { key: 'run', is: 'start' } },
    { key: 'port', label: 'Port', type: 'number', placeholder: 'Another one each time', note: 'For other programs that use this server too', when: { key: 'run', is: 'start' } },
    { key: 'key', label: 'Key for other programs', type: 'secret', placeholder: 'Another one each time', when: { key: 'run', is: 'start' } },
    { key: 'parallel', label: 'Requests at once', type: 'number', default: 1 },
  ],
  create(options, host) {
    if (options.run === 'start') {
      const own = new OwnServer(options, host)
      return {
        queueKey: `own ${own.folder}`,
        concurrency: Math.max(1, Number(options.parallel) || 1),
        async listModels(signal) {
          const has = (m: { architecture?: { input_modalities?: string[] } }, k: string) => m.architecture?.input_modalities?.includes(k)
          return (await own.models(signal)).map((m) => ({ id: m.id, contextWindow: m.context_length || undefined, vision: has(m, 'image'), audio: has(m, 'audio'), video: has(m, 'video'), tools: true }))
        },
        async *chat(req, signal) {
          yield* own.bring(req.model, signal)
          const { base, headers } = await own.ready()
          yield* host.openaiChat({ baseUrl: base, apiKey: headers.authorization!.slice(7), progress: true }, req, signal)
        },
        manage: own.manage,
        dispose: () => own.stop(),
      }
    }
    const baseUrl = String(options.baseUrl ?? '').trim().replace(/\/+$/, '').replace(/\/v1$/, '')
    const apiKey = options.apiKey ? String(options.apiKey) : undefined
    const headers = apiKey ? { authorization: `Bearer ${apiKey}` } : undefined
    return {
      queueKey: baseUrl,
      concurrency: Math.max(1, Number(options.parallel) || 1),
      async listModels(signal) {
        const { data } = await host.getJson<{
          data: { id: string; status?: unknown; meta?: { n_ctx?: number } | null; architecture?: { input_modalities?: string[] } }[]
        }>(`${baseUrl}/v1/models`, { headers, signal })
        const props = await host.getJson<{
          default_generation_settings?: { n_ctx?: number; params?: Record<string, unknown> }
          modalities?: { vision?: boolean; audio?: boolean; video?: boolean }
          chat_template?: string
        }>(`${baseUrl}/props`, { headers, signal }, 5_000).catch(() => undefined)
        // In router mode /props describes the router, not each model.
        const own = data.length === 1 ? props : undefined
        return data.map((m) => ({
          id: m.id,
          contextWindow: own?.default_generation_settings?.n_ctx || m.meta?.n_ctx || undefined,
          vision: own?.modalities?.vision ?? m.architecture?.input_modalities?.includes('image'),
          audio: own?.modalities?.audio ?? m.architecture?.input_modalities?.includes('audio'),
          video: own?.modalities?.video ?? m.architecture?.input_modalities?.includes('video'),
          tools: true, efforts: levels(own?.chat_template),
          // A router reports a status for each model, and does look at the name.
          ...(own && !m.status && { only: true }),
          sampling: usual(own?.default_generation_settings?.params),
        }))
      },
      chat: (req, signal) => host.openaiChat({ baseUrl, apiKey, progress: true }, req, signal),
      // Only for looking: what somebody else started is theirs to change.
      manage: {
        async list(signal) {
          const { data } = await host.getJson<{ data: { id: string; meta?: { size?: number; n_ctx?: number } | null; status?: { value: string }; context_length?: number; architecture?: { input_modalities?: string[] } }[] }>(`${baseUrl}/v1/models`, { headers, signal })
          const props = await host.getJson<{ is_sleeping?: boolean; default_generation_settings?: { n_ctx?: number }; modalities?: { vision?: boolean } }>(`${baseUrl}/props`, { headers, signal }, 5_000).catch(() => undefined)
          return data.map((m) => ({
            id: m.id, bytes: m.meta?.size, context: m.context_length ?? (props?.default_generation_settings?.n_ctx || m.meta?.n_ctx), vision: m.architecture?.input_modalities?.includes('image') ?? props?.modalities?.vision,
            state: m.status ? (/^(loaded|loading|sleeping)$/.test(m.status.value) ? m.status.value as 'loaded' : 'stored') : props?.is_sleeping ? 'sleeping' as const : 'loaded' as const,
          }))
        },
      },
    }
  },
}
/** llama.cpp names itself, also when it wants a key. */
extension.recognize = async (_, ask) => {
  const props = await ask('/props'), p = props?.json as { default_generation_settings?: unknown } | undefined
  if (!p?.default_generation_settings && !/llama\.cpp/i.test(props?.server ?? '')) return undefined
  const list = await ask('/v1/models')
  return { needsKey: list?.status === 401 || undefined, models: (list?.json as { data?: unknown[] } | undefined)?.data?.length }
}
const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
/** The amounts of thinking that the template of a model asks for by name. One or none says nothing: some only know on and off. */
function levels(template?: string) {
  if (!template?.includes('reasoning_effort')) return undefined
  const near = template.split(/\{%|\{\{/).filter((s) => s.includes('reasoning_effort')).join(' '), found = LEVELS.filter((l) => new RegExp(`['"]${l}['"]`).test(near))
  return found.length > 1 ? found : undefined
}
/** The server keeps these with single precision, so .95 comes as .949999988. */
function usual(p?: Record<string, unknown>) {
  const n = (k: string) => (typeof p?.[k] === 'number' ? Number(p[k].toFixed(3)) : undefined)
  return p && { temperature: n('temperature'), topP: n('top_p'), topK: n('top_k'), minP: n('min_p'), repeatPenalty: n('repeat_penalty') }
}
export default extension
