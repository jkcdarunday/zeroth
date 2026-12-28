import type { Download, LlamaInfo, LlamaVariant } from '../../shared/models'
import type { Settings } from '../../shared/types'
import { api } from './api'

export const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)} GB` : `${Math.round(n / 1e6)} MB`)
export const Bar = ({ d }: { d: Download }) => <span className="get-bar" role="progressbar" aria-label={d.name} aria-valuenow={d.total ? Math.round(d.done / d.total * 100) : undefined}><b style={{ width: `${d.total ? d.done / d.total * 100 : 0}%` }} /></span>
/** A llama-server that Zeroth starts itself, with the program if there is none. */
export async function addLlama(settings: Settings, llama: LlamaInfo, onSave: (p: Partial<Settings>) => Promise<void>, variant: LlamaVariant = llama.usual) {
  if (!settings.providers.some((p) => p.kind === 'llama-server' && p.options.run === 'start')) await onSave({ providers: [...settings.providers, { id: `p${Date.now().toString(36)}`, name: 'llama.cpp', kind: 'llama-server', options: { run: 'start', context: 32768, idle: 15, parallel: 1 } }] })
  if (!llama.program) await api.changeLlama(variant)
}
