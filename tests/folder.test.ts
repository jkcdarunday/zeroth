import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { ownFolder } from '../src/core/folder'

it('keeps the folder of an earlier name only while there is none of today', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'hk-folder-')), of = () => path.basename(ownFolder(base, 'settings.json', '.', ['new', 'old', 'oldest']))
  expect(of()).toBe('.new')
  mkdirSync(path.join(base, '.old')); mkdirSync(path.join(base, '.new'))
  expect(of()).toBe('.new')
  writeFileSync(path.join(base, '.old', 'settings.json'), '{}')
  expect(of()).toBe('.old')
  writeFileSync(path.join(base, '.new', 'settings.json'), '{}')
  expect(of()).toBe('.new')
})
