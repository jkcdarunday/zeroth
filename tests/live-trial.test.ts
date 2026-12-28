import { expect, it } from 'vitest'
import { findServers } from '../src/core/findServers'
import { ProviderRegistry } from '../src/core/providers/registry'
import { tryModel } from '../src/core/trial'
import { builtinExtensions } from '../src/extensions'

/** LIVE_TRIAL=http://127.0.0.1:PORT tries out the first model of a llama-server, which has to be yours to use. */
it.skipIf(!process.env.LIVE_TRIAL)('finds a real server and tries its model out', async () => {
  const registry = new ProviderRegistry(); for (const e of builtinExtensions) registry.register(e)
  const found = await findServers(registry, []); console.log(found); expect(found.map((f) => f.address)).toContain(process.env.LIVE_TRIAL)
  const api = registry.get({ id: 'l', name: 'l', kind: 'llama-server', options: { baseUrl: process.env.LIVE_TRIAL! } }, 300_000), [m] = await api.listModels()
  const trial = await tryModel((ref, req, signal) => api.chat({ model: ref.model, effort: 'low', contextWindow: 16_384, ...req }, signal), { providerId: 'l', model: m!.id }, { vision: m!.vision, space: 'pixel' }, () => {}, AbortSignal.timeout(280_000))
  console.log(JSON.stringify(trial, null, 1)); expect(trial.error).toBeUndefined(); expect(trial.verdict).toBeDefined()
}, 300_000)
