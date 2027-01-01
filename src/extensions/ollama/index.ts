import type { Message, ModelInfo, ProviderExtension } from '../../extension-api'
import { OwnOllama } from './own'

interface Chunk {
  error?: string
  message?: {
    content?: string
    thinking?: string
    tool_calls?: { id?: string; function: { name: string; arguments: unknown } }[]
  }
  done?: boolean
  done_reason?: string
  prompt_eval_count?: number
  eval_count?: number; /** Nanoseconds. */ eval_duration?: number
}

/** Ollama sets memory aside for the whole context, and what does not fit on the graphics card runs many times slower. */
const USUAL = 32_768

/** Uses the native API rather than /v1, because /v1 cannot set the context size. */
const extension: ProviderExtension = {
  apiVersion: 1,
  id: 'ollama',
  name: 'Ollama',
  options: [
    { key: 'run', label: 'Server', type: 'choice', default: 'connect', choices: [{ value: 'connect', label: 'Connect to a running one' }, { value: 'start', label: 'Started by Zeroth' }], note: 'Zeroth can start an Ollama of its own, such as a build you made, next to the one that runs already' },
    { key: 'baseUrl', label: 'Address', type: 'url', default: 'http://127.0.0.1:11434', when: { key: 'run', is: 'connect' } },
    { key: 'program', label: 'Program', type: 'text', placeholder: 'ollama', note: 'Full path of your build. Empty takes the one that is installed.', when: { key: 'run', is: 'start' } },
    { key: 'folder', label: 'Folder with models', type: 'text', placeholder: 'The usual one of Ollama', when: { key: 'run', is: 'start' } },
    { key: 'idle', label: 'Free the memory after', type: 'number', default: 15, note: 'Minutes without a request; 0 is never', when: { key: 'run', is: 'start' } },
    { key: 'env', label: 'Variables', type: 'text', placeholder: 'OLLAMA_FLASH_ATTENTION=1 OLLAMA_KV_CACHE_TYPE=q8_0', note: 'Settings for Ollama and its graphics libraries', when: { key: 'run', is: 'start' } },
  ],
  create(options, host) {
    const own = options.run === 'start' ? new OwnOllama(options, host) : undefined
    const address = String(options.baseUrl ?? '').trim().replace(/\/+$/, '').replace(/\/(v1|api)$/, '')
    const at = async () => own?.ready() ?? address
    return {
      queueKey: own ? `own ollama ${options.program ?? ''} ${options.folder ?? ''}` : address,
      dispose: () => own?.stop(),
      async listModels(signal) {
        const baseUrl = await at()
        const { models } = await host.getJson<{ models: { name: string }[] }>(`${baseUrl}/api/tags`, { signal })
        const found = await Promise.all(models.map(async ({ name }): Promise<ModelInfo | undefined> => {
          try {
            const show = await host.getJson<{ capabilities?: string[]; model_info?: Record<string, unknown> }>(
              `${baseUrl}/api/show`, { method: 'POST', body: JSON.stringify({ model: name }), signal })
            const caps = show.capabilities
            if (caps && !caps.includes('completion')) return undefined // embedding models
            const ctx = Object.entries(show.model_info ?? {}).find(([k]) => k.endsWith('.context_length'))?.[1]
            const max = typeof ctx === 'number' ? ctx : undefined
            return { id: name, contextWindow: max, usualContext: max && !/[:-]cloud$/.test(name) ? Math.min(max, USUAL) : undefined, vision: caps?.includes('vision'), tools: caps?.includes('tools') }
          } catch {
            return { id: name }
          }
        }))
        return found.filter((m) => m !== undefined)
      },

      manage: {
        ...(own ? { log: own.log } : {}),
        source: 'ollama.com and Hugging Face',
        async list(signal) {
          const baseUrl = await at()
          const [{ models }, { models: held }] = await Promise.all([
            host.getJson<{ models: { name: string; size?: number; details?: { parameter_size?: string; quantization_level?: string } }[] }>(`${baseUrl}/api/tags`, { signal }),
            host.getJson<{ models: { name: string; size?: number; size_vram?: number; context_length?: number }[] }>(`${baseUrl}/api/ps`, { signal }),
          ])
          return models.map((m) => {
            const live = held.find((x) => x.name === m.name)
            return { id: m.name, bytes: m.size, state: live ? 'loaded' as const : 'stored' as const, memory: live?.size, graphics: live?.size_vram, context: live?.context_length, note: [m.details?.parameter_size, m.details?.quantization_level].filter(Boolean).join(' '), removable: true }
          })
        },
        // An empty request reads a model in, or lets go of it.
        load: async (model, { context, signal }) => { await host.getJson(`${await at()}/api/generate`, { method: 'POST', body: JSON.stringify({ model, stream: false, keep_alive: own ? own.keep : '15m', ...(context ? { options: { num_ctx: context } } : {}) }), signal }, 600_000) },
        unload: async (model) => { await host.getJson(`${await at()}/api/generate`, { method: 'POST', body: JSON.stringify({ model, stream: false, keep_alive: 0 }) }, 60_000) },
        async remove(model) {
          const res = await fetch((await host.reach?.(`${await at()}/api/delete`)) ?? `${await at()}/api/delete`, { method: 'DELETE', body: JSON.stringify({ model }) })
          if (!res.ok) throw new Error(`Ollama could not delete it (${res.status}).`)
        },
        async find(words, signal) {
          // Ollama has no search of its own for programs, but takes names from its site, and files from Hugging Face.
          const name = words.trim().toLowerCase(), own = /^[\w.-]+(\/[\w.-]+)?(:[\w.-]+)?$/.test(name) ? [{ id: `ollama:${name}`, name, note: 'ollama.com, if it has one by this name', sizes: [{ id: name, name: name.includes(':') ? name.split(':')[1]! : 'latest', bytes: 0 }] }] : []
          return [...own, ...(await host.hub.find(words, signal))]
        },
        sizes: async (family, signal) => (await host.hub.sizes(family, signal)).map((s) => ({ ...s, id: `hf.co/${family}:${s.name}` })),
        async download(model, step, signal) {
          const parts = new Map<string, { total: number; done: number }>()
          for await (const line of host.streamLines(`${await at()}/api/pull`, { method: 'POST', body: JSON.stringify({ model, stream: true }) }, signal)) {
            const e = JSON.parse(line) as { error?: string; digest?: string; total?: number; completed?: number }
            if (e.error) throw new Error(e.error)
            if (!e.digest || !e.total) continue
            parts.set(e.digest, { total: e.total, done: e.completed ?? 0 })
            const all = [...parts.values()]
            step(all.reduce((n, p) => n + p.done, 0), all.reduce((n, p) => n + p.total, 0))
          }
        },
      },

      async *chat(req, signal) {
        const s = req.sampling
        const body = {
          model: req.model,
          messages: [{ role: 'system', content: req.system }, ...req.messages.map(toWire)],
          stream: true,
          ...(req.schema ? { format: req.schema } : {}),
          options: { num_ctx: req.contextWindow, ...(s ? { temperature: s.temperature, top_p: s.topP, top_k: s.topK, min_p: s.minP, repeat_penalty: s.repeatPenalty } : {}), ...(req.maxOutputTokens ? { num_predict: req.maxOutputTokens } : {}) },
          ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: t })) } : {}),
          // Ollama has no "xhigh"; "high" is its top level.
          ...(req.effort !== 'default' ? { think: req.effort === 'none' ? false : /^(?:minimal|low)$/.test(req.effort) ? 'low' : req.effort === 'medium' ? 'medium' : 'high' } : {}),
        }
        const think = host.thinkSplitter()
        let reason = 'stop'
        for await (const line of host.streamLines(`${await at()}/api/chat`, { method: 'POST', body: JSON.stringify(body) }, signal)) {
          const chunk = JSON.parse(line) as Chunk
          if (chunk.error) throw new Error(chunk.error)
          if (chunk.message?.thinking) yield { type: 'reasoning', delta: chunk.message.thinking }
          if (chunk.message?.content) yield* think.push(chunk.message.content)
          for (const tc of chunk.message?.tool_calls ?? []) {
            yield { type: 'tool_call', call: { id: tc.id || host.newCallId(), name: tc.function.name, ...host.parseArgs(tc.function.arguments) } }
          }
          if (chunk.done) {
            reason = chunk.done_reason ?? 'stop'
            yield { type: 'usage', promptTokens: chunk.prompt_eval_count ?? 0, outputTokens: chunk.eval_count ?? 0, outputPerSecond: chunk.eval_count && chunk.eval_duration ? chunk.eval_count / (chunk.eval_duration / 1e9) : undefined }
          }
        }
        yield* think.flush()
        yield { type: 'finish', reason }
      },
    }
  },
}
extension.recognize = async (_, ask) => {
  const version = (await ask('/api/version'))?.json as { version?: unknown } | undefined
  if (typeof version?.version !== 'string') return undefined
  const list = (await ask('/api/tags'))?.json as { models?: unknown[] } | undefined
  return Array.isArray(list?.models) ? { models: list.models.length } : undefined
}
export default extension

function toWire(m: Message): Record<string, unknown> {
  if (m.role === 'tool') return { role: 'tool', content: m.text, tool_name: m.toolName, tool_call_id: m.toolCallId }
  return {
    role: m.role,
    content: m.text,
    ...(m.reasoning ? { thinking: m.reasoning } : {}),
    ...(m.images?.some((i) => i.mime.startsWith('image/')) ? { images: m.images.filter((i) => i.mime.startsWith('image/')).map((i) => i.base64) } : {}),
    ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, function: { name: c.name, arguments: c.args } })) } : {}),
  }
}
