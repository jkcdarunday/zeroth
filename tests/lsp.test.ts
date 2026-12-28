import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { gitlab, isGitlab } from '../src/core/gitlab'
import { LanguageServers } from '../src/core/lsp'

let dir: string
const PATH = process.env.PATH
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'hk-lsp-')) })
afterEach(() => { process.env.PATH = PATH; rmSync(dir, { recursive: true, force: true }) })

// Needs a real one: LSP_DIR is a folder in which typescript-language-server and typescript 5 are installed.
it.skipIf(!process.env.LSP_DIR)('asks a real language server', async () => {
  process.env.PATH = `${process.env.LSP_DIR}/node_modules/.bin:${PATH}`
  writeFileSync(path.join(dir, 'tsconfig.json'), '{}')
  writeFileSync(path.join(dir, 'a.ts'), 'export function heron(n: number) { return n + 1 }\n')
  writeFileSync(path.join(dir, 'b.ts'), "import { heron } from './a'\nconsole.log(heron(2))\n")
  const s = new LanguageServers()
  try {
    expect(await s.ask(dir, 'definition', path.join(dir, 'b.ts'), 2, 14)).toEqual([{ file: path.join(dir, 'a.ts'), line: 1, text: expect.stringContaining('function heron') }])
    expect((await s.ask(dir, 'references', path.join(dir, 'a.ts'), 1, 18)).length).toBeGreaterThan(0)
    expect((await s.ask(dir, 'hover', path.join(dir, 'b.ts'), 2, 14))[0]!.text).toContain('heron(n: number)')
  } finally { await s.close() }
}, 60_000)

it('speaks to GitLab through glab', async () => {
  const bin = path.join(dir, 'bin'), log = path.join(dir, 'log'), repo = path.join(dir, 'r')
  mkdirSync(bin); mkdirSync(repo)
  writeFileSync(path.join(bin, 'glab'), `#!/usr/bin/env node
const a = process.argv.slice(2), at = a.at(-1), fs = require('fs')
fs.appendFileSync(${JSON.stringify(log)}, a[2] + ' ' + at + (a.includes('--input') ? ' ' + fs.readFileSync(0, 'utf8') : '') + '\\n')
const mr = { iid: 4, title: 'Add', author: { username: 'ann' }, source_branch: 'x', target_branch: 'main', updated_at: '2026-01-01T00:00:00Z', web_url: 'u', state: 'opened', sha: 'a'.repeat(40), diff_refs: { base_sha: 'b', start_sha: 'b', head_sha: 'h' }, head_pipeline: { id: 9 } }
const out = at.includes('/jobs') ? [{ id: 7, stage: 'test', name: 'unit', status: 'failed' }] : at.includes('/diffs') ? [{ old_path: 'a', new_path: 'a', diff: '@@ -1 +1 @@\\n-x\\n+y\\n' }] : at.includes('/discussions') && a[2] === 'GET' ? [{ id: 'd1', notes: [{ body: 'why', author: { username: 'bo' }, created_at: '2026-01-01T00:00:00Z', position: { new_path: 'a', new_line: 1 } }] }] : at.includes('?state') ? [mr] : at === 'user' ? { username: 'me' } : mr
console.log(JSON.stringify(out))`)
  chmodSync(path.join(bin, 'glab'), 0o755)
  process.env.PATH = `${bin}:${PATH}`
  execFileSync('git', ['init', '-q'], { cwd: repo }); execFileSync('git', ['remote', 'add', 'origin', 'git@gitlab.com:a/b.git'], { cwd: repo })
  expect(await isGitlab(repo)).toBe(true)
  expect(await gitlab.listPulls(repo, 'mine')).toMatchObject([{ number: 4, branch: 'x', state: 'OPEN' }])
  expect(await gitlab.viewPull(repo, 4)).toMatchObject({ checks: [{ name: 'test: unit', state: 'failed', job: '7' }], diff: expect.stringContaining('+++ b/a\n@@ -1 +1 @@'), lines: [{ id: 'd1', file: 'a', line: 1, text: 'why' }] })
  await gitlab.submitReview(repo, 4, { event: 'APPROVE', body: 'Good', comments: [{ file: 'a', line: 1, side: 'RIGHT', text: 'Hm' }] })
  const said = execFileSync('cat', [log], { encoding: 'utf8' })
  expect(said).toContain('POST projects/:id/merge_requests/4/discussions {"body":"Hm","position":{"base_sha":"b"')
  expect(said).toContain('POST projects/:id/merge_requests/4/approve')
})
