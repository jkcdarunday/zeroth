import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { PrivateFolders } from '../src/core/privateFolders'

it('takes away folders of private chats, also after a crash, but not those of another Zeroth that runs', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hk-private-')), p = new PrivateFolders(dir), dead = path.join(dir, '999999999-a'), others = path.join(dir, `${process.ppid}-b`)
  await mkdir(dead); await mkdir(others)
  await p.start()
  expect([existsSync(dead), existsSync(others)]).toEqual([false, true])
  const mine = p.fresh(), outside = path.join(dir, '..', path.basename(dir) + '-x')
  await mkdir(mine); await mkdir(outside)
  await p.drop(outside); await p.close()
  expect([existsSync(mine), existsSync(others), existsSync(outside)]).toEqual([false, true, true])
  await rm(dir, { recursive: true }); await rm(outside, { recursive: true })
})
