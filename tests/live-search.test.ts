import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { Searx } from '../src/core/searx'
import { webSearch } from '../src/core/tools/web'
import type { ToolContext } from '../src/core/tools/types'
import type { SearchServer } from '../src/shared/types'

/** Needs Podman or Docker and the internet: LIVE_SEARCH=1. */
test.skipIf(!process.env.LIVE_SEARCH)('sets up a search server, searches, and clears up', async () => {
  const seen: SearchServer[] = [], s = new Searx(path.join(mkdtempSync(path.join(tmpdir(), 'hk-')), 'search'), 'test', (x) => seen.push(x))
  const look = (query: string) => webSearch(() => s.start()).run({ query }, { signal: AbortSignal.timeout(280_000) } as ToolContext)
  const [a, b] = await Promise.all([look('electron release notes'), look('sqlite documentation')])
  expect(String(a.text)).toContain('http'); expect(String(b.text)).toContain('sqlite')
  expect((await s.state()).state).toBe('running')
  expect(seen.some((x) => x.state === 'making')).toBe(true)
  await s.stop()
  expect((await s.state()).state).toBe('stopped')
  await s.update()
  expect((await s.state()).state).toBe('running')
  await s.remove()
  expect((await s.state()).state).toBe('stopped')
}, 300_000)
