import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import type { ContainerSpec } from '../src/core/containers'
import { Containers, containerProgram } from '../src/core/containers'
import { commandEnv, exec, sandboxArgv } from '../src/core/tools/sandbox'

// Needs podman or docker: LIVE_CONTAINERS=1.
const live = it.skipIf(!process.env.LIVE_CONTAINERS || !containerProgram())
live('keeps one container for a project, and ends what is stopped', async () => {
  const base = path.join(homedir(), '.cache', 'hk-live'); mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(path.join(base, 'My App ')), notes: string[] = []
  execFileSync('git', ['init', '-q', dir]); writeFileSync(path.join(dir, '.env'), 'SECRET=1')
  const all = new Containers({ emit: (i) => notes.push(`${i.state} ${i.note ?? ''}`), busy: () => false, reserved: () => new Set() })
  const spec: ContainerSpec = { image: process.env.LIVE_IMAGE ?? 'alpine:latest', setup: 'echo made > /etc/made-by-setup', folders: [], files: [], net: true }
  const sh = async (command: string, o: Partial<ContainerSpec> = {}, ms = 60_000, signal = new AbortController().signal) => {
    const inside = all.inside(dir, { ...spec, ...o }), box = { files: [], reads: [], vars: { GREETING: 'hello there' }, inside }
    await inside.start()
    const r = await exec(sandboxArgv('workspace-write', dir, command, [], box), { cwd: dir, env: commandEnv('workspace-write', box), signal, timeoutMs: ms })
    return { ...r, output: r.output.trim() }
  }
  try {
    expect((await all.state(dir)).state).toBe('none')
    expect((await sh('id -u; pwd; echo "$GREETING"; cat /etc/made-by-setup')).output.split('\n')).toEqual(['0', dir, 'hello there', 'made'])
    expect((await sh('wget -T 8 -qO- http://example.com | grep -ci "<html"')).output).toBe('1')
    expect(await sh('exit 3')).toMatchObject({ code: 3 })
    // What is installed and what is left running is there for the next command. Files belong to the user.
    await sh('echo tool > /usr/local/bin/tool; echo x > "made here"; (sleep 300 >/dev/null 2>&1 &)')
    expect((await sh('cat /usr/local/bin/tool; ps | grep -c "[s]leep 300"')).output).toContain('tool\n1')
    expect(statSync(path.join(dir, 'made here')).uid).toBe(process.getuid!())
    expect((await sh('touch .git/hooks/x; ls /home; ls ~/.ssh 2>&1; ls /var/run/docker.sock 2>&1')).output).toMatch(/Read-only/)
    // Ended with everything below it.
    expect(await sh('sleep 777 & sleep 777', {}, 1500)).toMatchObject({ timedOut: true }); await new Promise((r) => setTimeout(r, 1500))
    expect((await sh('ps | grep -c "[s]leep 777"')).output).toBe('0')
    // Other limits need another container, and what was installed comes along.
    const hidden = { net: false, files: [{ path: '.env', access: 'none' as const }] }
    expect((await sh('cat /usr/local/bin/tool .env; grep -c : /proc/net/dev; wget -T 5 -qO- http://example.com 2>&1 | grep -ci html', hidden)).output).toBe('tool\n1\n0')
    expect(readFileSync(path.join(dir, '.env'), 'utf8')).toBe('SECRET=1')
    await all.stop(dir); expect((await all.state(dir)).state).toBe('stopped')
    expect((await sh('cat /usr/local/bin/tool', hidden)).output).toBe('tool')
    // Another setup or image starts afresh.
    expect((await sh('ls /usr/local/bin', { setup: undefined })).output).toBe('')
    await expect(all.inside(dir, { ...spec, setup: 'echo broken; exit 9' }).start()).rejects.toThrow(/could not be made/); expect((await all.state(dir)).state).toBe('none')
  } finally { await all.remove(dir); await all.close(); execFileSync('rm', ['-rf', dir]) }
  expect((await all.state(dir)).state).toBe('none'); console.log(notes.join('\n'))
}, 170_000)

live('builds what a devcontainer.json describes, and lets this computer reach its servers', async () => {
  const base = path.join(homedir(), '.cache', 'hk-live'); mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(path.join(base, 'dev ')), notes: string[] = [], put = (n: string, x: unknown) => { mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); writeFileSync(path.join(dir, n), typeof x === 'string' ? x : JSON.stringify(x)) }
  const taken = createServer().listen(4801, '127.0.0.1'), kept = new Set([4802])
  put('.env', 'SECRET=1'); put('hello.txt', 'hi')
  put('.devcontainer/Dockerfile', 'ARG BASE\nFROM debian:stable-slim AS one\nRUN echo one > /one\nFROM one\nCOPY . /seen\nENV FROM_IMAGE=yes')
  put('.devcontainer/devcontainer.json', { build: { dockerfile: 'Dockerfile', context: '..' }, features: { './own': { greeting: "it's me" }, ...(process.env.LIVE_FEATURE && { [process.env.LIVE_FEATURE]: {} }) }, remoteEnv: { PATH: '${containerEnv:PATH}:/more', BOTH: '${containerEnv:FROM_IMAGE}' }, postCreateCommand: 'pwd > /created; ls /workspaces >> /created', postStartCommand: 'echo x >> /starts' })
  put('.devcontainer/own/devcontainer-feature.json', { id: 'own', version: '1.0.0', name: 'Own', options: { greeting: { type: 'string', default: 'no' }, 'other-one': { type: 'string', default: 'usual' } }, containerEnv: { PATH: '/own/bin:${PATH}' } })
  put('.devcontainer/own/install.sh', '#!/bin/sh\nset -e\nmkdir -p /own/bin; printf \'#!/bin/sh\\necho "%s"\\n\' "$GREETING $OTHER_ONE" > /own/bin/hello; chmod +x /own/bin/hello')
  const all = new Containers({ emit: (i) => { notes.push(`${i.state} ${i.note ?? ''}`); if (process.env.LIVE_TELL) process.stderr.write(`${Math.round(performance.now())} ${notes.at(-1)}\n`) }, busy: () => false, reserved: () => kept })
  const inside = all.inside(dir, { image: './.devcontainer/devcontainer.json', folders: [], files: [{ path: '.env', access: 'none' }], net: true })
  const sh = async (command: string) => { await inside.start(); const box = { files: [], reads: [], inside }, r = await exec(sandboxArgv('workspace-write', dir, command, [], box), { cwd: dir, env: commandEnv('workspace-write', box), signal: new AbortController().signal, timeoutMs: 20_000 }); return r.output.trim() }
  try {
    if (process.env.LIVE_FEATURE) console.log(await sh(process.env.LIVE_FEATURE_CHECK ?? 'true'))
    else expect(await sh('hello; echo "$PATH $BOTH"; cat /one /created /starts; ls -A /seen')).toBe(`it's me usual\n/own/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/more yes\none\n${dir}\n${path.basename(dir)}\nx\n.devcontainer\nhello.txt`)
    await all.stop(dir); expect(await sh('cat /starts')).toBe('x\nx')
    // Perl is part of Debian. It answers with what it was asked, and closes.
    const serve = (port: number, host = '127.0.0.1') => sh(`(perl -MIO::Socket::INET -e '$s = IO::Socket::INET->new(Listen => 20, LocalAddr => "${host}", LocalPort => ${port}, ReuseAddr => 1) or die; while ($c = $s->accept) { if (fork) { close $c; next } $n = 0; while (<$c>) { $n = $1 if /content-length: (\\d+)/i; last if /^\\r?$/ } read $c, $b, $n; print $c "HTTP/1.1 200 OK\\r\\nconnection: close\\r\\n\\r\\nport ${port} got " . length($b) . ("." x 300000); exit }' >/dev/null 2>&1 &) ; sleep 0.4`)
    for (const p of [4800, 4801, 4802]) await serve(p)
    expect((await all.state(dir)).ports).toEqual([4800, 4801, 4802])
    const at = await all.ports.reach(dir, 4800); expect(at).toBe(4800)
    const began = Date.now(), bodies = await Promise.all(Array.from({ length: 12 }, (_, i) => fetch('http://localhost:4800/', { method: 'POST', body: 'y'.repeat(i * 50_000) }).then((r) => r.text())))
    bodies.forEach((b, i) => { expect(b.slice(0, 30)).toContain(`port 4800 got ${i * 50_000}.`); expect(b.length).toBeGreaterThan(300_000) }); console.log(`12 requests in ${Date.now() - began} ms`)
    // Taken here, or kept for a server of the user: another port leads there.
    for (const p of [4801, 4802]) { const other = (await all.ports.reach(dir, p))!; expect(other).not.toBe(p); expect(await (await fetch(`http://127.0.0.1:${other}/`)).text()).toContain(`port ${p} got 0`); expect(await all.ports.reach(dir, other)).toBe(other) }
    expect(await all.ports.reach(dir, 4899)).toBeUndefined()
    put('.devcontainer/Dockerfile', 'FROM debian:stable-slim'); expect((await all.state(dir)).note).toContain('has changed since')
    await all.stop(dir); await expect(fetch('http://127.0.0.1:4800/')).rejects.toThrow()
    put('.devcontainer/Dockerfile', 'FROM debian:stable-slim\nRUN exit 4'); await all.remove(dir); await expect(inside.start()).rejects.toThrow(/could not be built/)
  } finally { taken.close(); await all.remove(dir); await all.close(); execFileSync('rm', ['-rf', dir]); console.log(notes.join('\n')) }
}, 170_000)

live('reaches servers in small containers without bash, and without internet', async () => {
  const base = path.join(homedir(), '.cache', 'hk-live'); mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(path.join(base, 'alp ')), all = new Containers({ emit() {}, busy: () => false, reserved: () => new Set() }), i = all.inside(dir, { image: 'alpine:latest', folders: [], files: [], net: false })
  writeFileSync(path.join(dir, 's'), '#!/bin/sh\nwhile read -r x; do [ ${#x} -le 1 ] && break; done; printf "HTTP/1.0 200 OK\\r\\n\\r\\n"; head -c 20000000 /dev/zero\n', { mode: 0o755 })
  try {
    await i.start(); const [p, a] = i.argv('(nc -lk -s 127.0.0.1 -p 4810 -e ./s >/dev/null 2>&1 &); sleep 0.4'); execFileSync(p, a)
    expect(await all.ports.reach(dir, 4810)).toBe(4810)
    for (const n of [1, 4]) { const t = Date.now(), got = await Promise.all(Array.from({ length: n }, () => fetch('http://127.0.0.1:4810/').then((r) => r.arrayBuffer()))); expect(got.map((b) => b.byteLength)).toEqual(Array(n).fill(20_000_000)); console.log(`${n} x 20 MB in ${Date.now() - t} ms`) }
  } finally { await all.remove(dir); await all.close(); execFileSync('rm', ['-rf', dir]) }
}, 25_000)
