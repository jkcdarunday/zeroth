import { createServer } from 'node:net'
import { expect, it } from 'vitest'
import { ContainerPorts } from '../src/core/containerPorts'

const row = (port: number) => `   0: 0100007F:${port.toString(16).toUpperCase().padStart(4, '0')} 00000000:0000 0A 00000000:00000000`
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

it('finds a server that began a moment ago, without asking for every request', async () => {
  const free = createServer().listen(0, '127.0.0.1'); await new Promise((ok) => free.once('listening', ok))
  const port = (free.address() as { port: number }).port; await new Promise((ok) => free.close(ok))
  let table = '', asked = 0
  const ports = new ContainerPorts({ argv: () => ['true', []], run: async () => { asked++; const t = table; await wait(20); return t }, reserved: () => new Set() })
  try {
    // A page with many files from a server that is not in the container.
    expect(await Promise.all(Array.from({ length: 60 }, () => ports.reach('/a', port)))).toEqual(Array(60).fill(undefined))
    expect(asked).toBeLessThanOrEqual(2)
    table = row(port); await wait(150)
    expect(await ports.reach('/a', port)).toBeTypeOf('number')
  } finally { ports.close() }
})
