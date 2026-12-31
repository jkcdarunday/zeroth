import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyPatch, blob, commit, diff, repoState, snapshot } from '../src/core/git'
import { decide, parseCommand, suggestRule } from '../src/core/rules'
import { Worktrees } from '../src/core/worktrees'
import { hunkPatch, parseDiff, sidesOf } from '../src/shared/diff'

let dir: string, repo: string
const sh = (...a: string[]) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' })
const put = (f: string, s: string | Buffer) => { mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); writeFileSync(path.join(repo, f), s) }
const get = (f: string, root = repo) => readFileSync(path.join(root, f), 'utf8')
const numbered = (edit: Record<number, string> = {}) => Array.from({ length: 40 }, (_, i) => edit[i] ?? `line ${i}`).join('\n') + '\n'

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'hk-git-'))
  repo = path.join(dir, 'repo')
  mkdirSync(repo)
  sh('init', '-q', '-b', 'main'); sh('config', 'user.email', 't@example.com'); sh('config', 'user.name', 'T')
  put('a.txt', numbered()); put('.gitignore', '.env\nnode_modules\n')
  sh('add', '-A'); sh('commit', '-qm', 'init')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('review', () => {
  it('shows changes while another git command has the repository locked', async () => {
    put('a.txt', numbered({ 3: 'staged' })); sh('add', 'a.txt'); put('a.txt', numbered({ 3: 'staged', 20: 'not staged' })); put('.git/index.lock', '')
    const d = await diff(repo, { scope: 'unstaged' }); expect(d).toContain('+not staged'); expect(d).not.toContain('+staged')
    rmSync(path.join(repo, '.git/index.lock'))
  })
  it('snapshots without touching the staging area', async () => {
    put('staged.txt', 'x'); sh('add', 'staged.txt'); put('new file.txt', 'y')
    const before = sh('status', '--porcelain')
    const tree = await snapshot(repo)
    expect(sh('ls-tree', '--name-only', tree)).toContain('new file.txt')
    expect(sh('status', '--porcelain')).toBe(before)
  })

  it('sees an edit of the same size made in the second of the commit', async () => {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    await wait(1000 - (Date.now() % 1000) + 20)
    put('quick.txt', 'one\n'); sh('add', '-A'); sh('commit', '-qm', 'x')
    put('quick.txt', 'two\n')
    await wait(1100)
    expect(await diff(repo, { scope: 'unstaged' })).toContain('+two')
  })

  it('stages, unstages and reverts one hunk at a time', async () => {
    put('a.txt', numbered({ 2: 'FIRST', 35: 'SECOND' }))
    const [file] = parseDiff(await diff(repo, { scope: 'unstaged' }))
    expect(file!.hunks).toHaveLength(2)
    await applyPatch(repo, hunkPatch(file!, file!.hunks[1]!), 'stage')
    const staged = await diff(repo, { scope: 'staged' })
    expect(staged).toContain('+SECOND')
    expect(staged).not.toContain('FIRST')
    const [rest] = parseDiff(await diff(repo, { scope: 'unstaged' }))
    await applyPatch(repo, hunkPatch(rest!, rest!.hunks[0]!), 'revert')
    expect(get('a.txt')).toBe(numbered({ 35: 'SECOND' }))
    await applyPatch(repo, staged, 'unstage')
    expect(await diff(repo, { scope: 'staged' })).toBe('')
  })

  it('gives both sides of a changed picture, in every scope', async () => {
    const one = Buffer.from([0x89, 0, 1]), two = Buffer.from([0x89, 0, 2]), three = Buffer.from([0x89, 0, 3])
    put('p.png', one); sh('add', '-A'); sh('commit', '-qm', 'one'); const turnTree = await snapshot(repo)
    put('p.png', two); sh('add', '-A'); put('p.png', three); put('new.png', one)
    const sides = async (req: Parameters<typeof diff>[1], file = 'p.png') => { const { before, after } = sidesOf(parseDiff(await diff(repo, req)).find((f) => f.path === file)!); return [before && await blob(repo, before), after && await blob(repo, after)] }
    expect(await sides({ scope: 'unstaged' })).toEqual([two, three]); expect(await sides({ scope: 'staged' })).toEqual([one, two])
    expect(await sides({ scope: 'turn', turnTree })).toEqual([one, three]); expect(await sides({ scope: 'unstaged' }, 'new.png')).toEqual([undefined, one])
    expect(await sides({ scope: 'staged', commit: 'HEAD' })).toEqual([undefined, one])
    expect(await blob(repo, '--batch')).toBeUndefined(); expect(await blob(repo, 'HEAD')).toBeUndefined()
  })
  it('handles new, deleted, binary and oddly named files', async () => {
    put('dir/é "q" b.txt', 'hi\n'); put('bin.dat', Buffer.from([0, 1, 2, 255])); rmSync(path.join(repo, 'a.txt'))
    const files = parseDiff(await diff(repo, { scope: 'unstaged' }))
    expect(files.map((f) => [f.path, f.status, f.binary])).toEqual([['a.txt', 'deleted', false], ['bin.dat', 'added', true], ['dir/é "q" b.txt', 'added', false]])
    const undo = await diff(repo, { scope: 'unstaged', binary: true })
    await applyPatch(repo, undo, 'revert')
    expect(existsSync(path.join(repo, 'bin.dat'))).toBe(false)
    expect(get('a.txt')).toBe(numbered())
    await applyPatch(repo, undo, 'apply')
    expect(readFileSync(path.join(repo, 'bin.dat'))).toEqual(Buffer.from([0, 1, 2, 255]))
  })

  it('is not fooled by content that looks like a diff', () => {
    const text = 'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n--- a/fake\n+++ b/fake\n same\n'
    const [f] = parseDiff(text)
    expect(f!.hunks[0]!.lines.map((l) => l.text)).toEqual(['-- a/fake', '++ b/fake', 'same'])
  })

  it('shows only the last turn, and only the thread folder', async () => {
    put('sub/one.txt', '1\n')
    const turnTree = await snapshot(repo)
    put('sub/two.txt', '2\n'); put('other.txt', '3\n')
    expect(parseDiff(await diff(repo, { scope: 'turn', turnTree })).map((f) => f.path)).toEqual(['other.txt', 'sub/two.txt'])
    expect(parseDiff(await diff(path.join(repo, 'sub'), { scope: 'turn', turnTree })).map((f) => f.path)).toEqual(['sub/two.txt'])
  })

  it('commits staged files only, or everything when nothing is staged', async () => {
    put('one', '1'); put('two', '2'); sh('add', 'one')
    await commit(repo, 'first')
    expect(sh('show', '--name-only', '--format=%s').trim().split('\n')).toEqual(['first', '', 'one'])
    await commit(repo, 'second')
    expect(sh('status', '--porcelain')).toBe('')
    expect(await repoState(repo)).toMatchObject({ branch: 'main', staged: 0, hasRemote: false })
  })
})

describe('worktrees', () => {
  it('starts with uncommitted changes and included files, and brings work back', async () => {
    const w = new Worktrees(path.join(dir, 'wt'))
    put('.env', 'KEY=1'); put('node_modules/x', 'big'); put('.worktreeinclude', '.env\n'); put('a.txt', numbered({ 1: 'mine' }))
    const { workspace, worktree } = await w.create('thread-one', repo, { withChanges: true })
    expect(get('a.txt', workspace)).toBe(numbered({ 1: 'mine' }))
    expect(get('.env', workspace)).toBe('KEY=1')
    expect(existsSync(path.join(workspace, 'node_modules'))).toBe(false)
    writeFileSync(path.join(workspace, 'made.txt'), 'by agent')
    expect(existsSync(path.join(repo, 'made.txt'))).toBe(false)

    const parked = await w.park('thread-one', worktree)
    expect(existsSync(workspace)).toBe(false)
    const back = await w.restore(parked)
    expect(get('made.txt', workspace)).toBe('by agent')
    expect(get('a.txt', workspace)).toBe(numbered({ 1: 'mine' }))

    // The project still has the edit that was copied at the start.
    expect(await w.applyToProject(back)).toBe(1)
    expect(get('a.txt')).toBe(numbered({ 1: 'mine' }))
    rmSync(path.join(repo, 'made.txt'))
    put('made.txt', 'in the way')
    await expect(w.applyToProject(back)).rejects.toThrow('nothing was applied')
    expect(get('a.txt')).toBe(numbered({ 1: 'mine' }))
    // Without that edit, everything is applied.
    sh('checkout', '-q', 'a.txt'); rmSync(path.join(repo, 'made.txt')); rmSync(path.join(repo, '.worktreeinclude')); put('a.txt', numbered({ 39: 'later' }))
    writeFileSync(path.join(workspace, 'a.txt'), numbered({ 1: 'mine again' }))
    expect(await w.applyToProject(back)).toBeGreaterThan(1)
    expect(get('a.txt')).toBe(numbered({ 1: 'mine again', 39: 'later' }))
    expect(get('made.txt')).toBe('by agent')
  })
})

describe('command rules', () => {
  const allow = (...prefix: string[]) => ({ action: 'allow' as const, prefix, project: '/p' })
  it('allows only when every part matches', () => {
    const rules = [allow('npm', 'install'), allow('git', 'commit'), { action: 'deny' as const, prefix: ['git', 'push'] }]
    expect(decide('npm install left-pad', rules, '/p')).toBe('allow')
    expect(decide('npm install && git commit -m "a b"', rules, '/p')).toBe('allow')
    expect(decide('npm install', rules, '/other')).toBe('ask')
    expect(decide('npm install; rm -rf /', rules, '/p')).toBe('ask')
    expect(decide('npm install && git push', rules, '/p')).toBe('deny')
    expect(decide('x=$(git push)', rules, '/p')).toBe('deny')
    expect(decide('npm installer', rules, '/p')).toBe('ask')
  })
  it('refuses to understand anything that hides its effect', () => {
    for (const c of ['npm install $(rm x)', 'npm install `rm x`', 'npm install "$X"', 'npm install > /etc/x', 'npm install & rm x', 'PATH=/x npm install', 'npm install <(x)', '{ npm install; }', "npm install 'x", 'np\\m install', 'npm install #x', 'n*m install']) {
      expect(parseCommand(c), c).toBeUndefined()
      expect(decide(c, [allow('npm', 'install')], '/p'), c).toBe('ask')
    }
    expect(parseCommand(`git commit -m 'it is; "fine"' "x \\"y\\" z"`)).toEqual([['git', 'commit', '-m', 'it is; "fine"', 'x "y" z']])
  })
  it('never suggests a prefix for programs that run anything', () => {
    expect(suggestRule('git commit -m x')).toEqual(['git', 'commit'])
    expect(suggestRule('npm run build')).toEqual(['npm', 'run'])
    expect(suggestRule('python3 -m http.server 80')).toEqual(['python3', '-m', 'http.server', '80'])
    expect(suggestRule('/usr/bin/env foo')).toEqual(['/usr/bin/env', 'foo'])
    expect(suggestRule('a && b')).toBeUndefined()
  })
})
