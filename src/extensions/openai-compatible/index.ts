import type { ProviderExtension } from '../../extension-api'

/** Any server with /v1/models and /v1/chat/completions: LM Studio, vLLM, LocalAI, `qvac serve`, ... */
const extension: ProviderExtension = {
  apiVersion: 1,
  id: 'openai-compatible',
  name: 'OpenAI-compatible server',
  description: 'LM Studio, vLLM, LocalAI and others',
  options: [
    { key: 'baseUrl', label: 'Address', type: 'url', default: 'http://127.0.0.1:1234' },
    { key: 'apiKey', label: 'API key', type: 'secret', placeholder: 'Optional' },
    { key: 'contextWindow', label: 'Context size (tokens)', type: 'number', placeholder: 'If the server does not report it' },
    { key: 'vision', label: 'Models can see images', type: 'boolean', default: false },
    { key: 'audio', label: 'Models can hear recordings', type: 'boolean', default: false },
    { key: 'video', label: 'Models can watch films', type: 'boolean', default: false },
  ],
  create(options, host) {
    const baseUrl = String(options.baseUrl ?? '').trim().replace(/\/+$/, '').replace(/\/v1$/, '')
    const apiKey = options.apiKey ? String(options.apiKey) : undefined
    return {
      queueKey: baseUrl,
      async listModels(signal) {
        const headers = apiKey ? { authorization: `Bearer ${apiKey}` } : undefined
        const { data } = await host.getJson<{ data: { id: string; max_model_len?: number }[] }>(`${baseUrl}/v1/models`, { headers, signal })
        return data.map((m) => ({
          id: m.id, contextWindow: Number(options.contextWindow) || m.max_model_len, vision: options.vision === true, audio: options.audio === true, video: options.video === true, tools: true,
        }))
      },
      chat: (req, signal) => host.openaiChat({ baseUrl, apiKey }, req, signal),
    }
  },
}
extension.recognize = async (_, ask) => {
  const list = ((await ask('/v1/models'))?.json as { data?: { id?: unknown; owned_by?: string }[] } | undefined)?.data
  if (!Array.isArray(list) || list.some((m) => typeof m?.id !== 'string')) return undefined
  const name = list[0]?.owned_by === 'vllm' ? 'vLLM' : (await ask('/api/v0/models'))?.status === 200 ? 'LM Studio' : 'Model server'
  return { name, models: list.length, general: true }
}
export default extension
