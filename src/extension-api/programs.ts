import { createServer } from 'node:net'

/** Where servers listen that Zeroth itself has started. */
export const ownPorts = new Set<number>()
export const freePort = () => new Promise<number>((ok, no) => { const s = createServer().once('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => { ownPorts.add(port); ok(port) }) }) })
/** Splits like a shell would, as far as quotes go. */
export const words = (s: string) => [...s.matchAll(/(?:[^\s"']|"[^"]*"|'[^']*')+/g)].map((m) => m[0].replace(/"([^"]*)"|'([^']*)'/g, (_, a?: string, b?: string) => a ?? b ?? ''))
export const nap = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** The last lines that say what went wrong. */
export function tail(log: string) {
  const lines = log.split('\n').map((l) => l.replace(/^[\d.]+ [EWID] /, '').trim()).filter(Boolean), bad = lines.filter((l) => /error|fail|unable|not enough|out of memory|invalid|cannot/i.test(l))
  return (bad.length ? bad : lines).slice(-3).join('\n').slice(-500)
}
