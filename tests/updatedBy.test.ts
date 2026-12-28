import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { updatedBy } from '../src/main/updates'

it.skipIf(process.platform !== 'linux')('leaves updates to the system only where it has our repository', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'hk-repos-')), app = '/opt/Zeroth/zeroth'
  const put = (file: string, text: string) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text) }
  const now = (program = app, env = {}) => updatedBy(program, env, root)
  put('etc/pacman.conf', '[core]\nInclude = x\n#[zeroth]\n'); expect(now()).toBeUndefined()
  put('etc/apt/sources.list.d/a.list', '# deb https://github.com/jkcdarunday/zeroth/releases/download/packages /\n'); expect(now()).toBeUndefined()
  put('etc/yum.repos.d/zeroth.repo', '[zeroth]\nname=Zeroth\n'); expect(now()).toContain('dnf')
  put('etc/apt/sources.list.d/a.list', 'deb [signed-by=/k.asc] https://github.com/jkcdarunday/zeroth/releases/download/packages /\n'); expect(now()).toContain('apt')
  put('etc/pacman.conf', '[core]\n\n[zeroth]\nServer = x\n'); expect(now()).toBe('sudo pacman -Syu')
  expect(now(app, { APPIMAGE: '/x' })).toBeUndefined(); expect(now('/home/me/zeroth/zeroth')).toBeUndefined()
  rmSync(root, { recursive: true })
})
