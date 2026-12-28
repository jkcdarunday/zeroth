import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ownLine, repoStatus } from '../src/core/statusLine'
import { ansiParts } from '../src/shared/ansi'

test('counts what changed, with or without a repository and a first commit', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hk-line-')), git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, stdio: 'pipe' })
  expect(await repoStatus(dir)).toEqual({}); expect(await repoStatus(path.join(dir, 'gone'))).toEqual({})
  git('init', '-q', '-b', 'main'); writeFileSync(path.join(dir, 'a'), '1\n2\n')
  expect(await repoStatus(dir)).toEqual({ branch: 'main', files: 1, plus: 0, minus: 0 })
  git('add', '.'); git('commit', '-qm', 'x'); writeFileSync(path.join(dir, 'a'), '1\n3\n4\n'); writeFileSync(path.join(dir, 'b'), 'new\n')
  expect(await repoStatus(dir)).toEqual({ branch: 'main', files: 2, plus: 2, minus: 1 })
})

test.skipIf(process.platform === 'win32')('runs a command of the user', async () => {
  const run = (c: string) => ownLine('t', c, { model: { display_name: 'qwen' } }, tmpdir())
  expect(await run('grep -o "qwen"; echo second; echo third; echo fourth')).toBe('qwen\nsecond\nthird')
  expect(await run('echo no; exit 1')).toBeUndefined(); expect(await run('true')).toBeUndefined()
  const slow = run('sleep 4; echo old'), began = Date.now()
  expect(await run('echo new')).toBe('new'); expect(await slow).toBe('new'); expect(Date.now() - began).toBeLessThan(2000)
})

test('reads colours and links of terminals', () => {
  expect(ansiParts('a \u001b[1;32mok\u001b[0m \u001b[38;2;1;2;3mrgb\u001b[39m\u001b[2K\u001b]0;title\u0007 \u001b]8;;https://a.example\u0007link\u001b]8;;\u0007\u001b]8;;javascript:x\u001b\\bad\u001b]8;;\u001b\\')).toEqual([
    { text: 'a ' }, { text: 'ok', bold: true, colour: '#6cbf7b' }, { text: ' ' }, { text: 'rgb', colour: 'rgb(1,2,3)' }, { text: ' ' }, { text: 'link', href: 'https://a.example' }, { text: 'bad' }])
})
