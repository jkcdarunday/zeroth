import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { renewExtensions } from '../src/core/providers/install'

it('renews the files of an installed extension, unless it needs other packages', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hk-renew-')), from = path.join(dir, 'from'), to = path.join(dir, 'to')
  const put = async (root: string, version: string, lock: string) => {
    await mkdir(path.join(root, 'x'), { recursive: true })
    for (const [f, text] of Object.entries({ 'zeroth.json': JSON.stringify({ id: 'x', name: 'X', version }), 'index.mjs': `// ${version}`, 'package.json': '{}', 'package-lock.json': lock })) await writeFile(path.join(root, 'x', f), text)
  }
  const code = () => readFile(path.join(to, 'x/index.mjs'), 'utf8')
  await put(from, '2', 'a')
  await renewExtensions(from, to)
  await expect(code()).rejects.toThrow('ENOENT')
  await put(to, '1', 'a'); await mkdir(path.join(to, 'x/node_modules')); await writeFile(path.join(to, 'x/node_modules/kept'), '')
  await renewExtensions(from, to)
  expect(await code()).toBe('// 2'); expect(await readFile(path.join(to, 'x/node_modules/kept'), 'utf8')).toBe('')
  await put(to, '1', 'b')
  await renewExtensions(from, to)
  expect(await code()).toBe('// 1')
})
