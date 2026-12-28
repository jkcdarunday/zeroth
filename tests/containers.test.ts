import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { listening, portsIn } from '../src/core/containerPorts'
import { fullName, suitable } from '../src/core/containers'
import { fillFrom, fullNames, ignoreFile, parseJsonc, readRecipe, recipesIn } from '../src/core/devcontainer'

let dir: string
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'hk-recipe-')); mkdirSync(path.join(dir, '.devcontainer')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const put = (name: string, x: unknown) => writeFileSync(path.join(dir, name), typeof x === 'string' ? x : JSON.stringify(x))

it('reads a devcontainer.json, and leaves out what would reach the computer', () => {
  expect(parseJsonc('{ // a\n "u": "http://x/*y*/", /* b */ "l": [1, 2,], }')).toEqual({ u: 'http://x/*y*/', l: [1, 2] })
  process.env.HK_SECRET = 'hunter2'
  put('Dockerfile', 'FROM node:20')
  put('.devcontainer/devcontainer.json', { build: { dockerfile: '../Dockerfile', context: '..', args: { V: 20 }, target: 'dev', options: ['--privileged'] }, features: { 'ghcr.io/devcontainers/features/go:1': '1.22', './own': { a: true } }, privileged: true, runArgs: ['--net=host'], remoteUser: 'root',
    mounts: ['source=/,target=/host,type=bind'], initializeCommand: 'touch /tmp/pwned', containerEnv: { TOKEN: '${localEnv:HK_SECRET}', D: '${localEnv:NOPE:else}', W: '${containerWorkspaceFolder}/x' }, remoteEnv: { PATH: '${containerEnv:PATH}:/more', gone: null },
    onCreateCommand: ['echo', "it's"], postCreateCommand: { a: 'npm ci', b: ['make', 'all'] }, postStartCommand: 'serve &' })
  const r = readRecipe(dir, './.devcontainer/devcontainer.json')
  expect(r).toMatchObject({ image: undefined, build: { args: { V: '20' }, target: 'dev' }, features: [{ ref: 'ghcr.io/devcontainers/features/go:1', options: { version: '1.22' } }, { ref: './own', options: { a: 'true' } }], start: 'serve &', folder: `/workspaces/${path.basename(dir)}` })
  expect(r.env).toEqual({ TOKEN: '', D: 'else', W: `${dir}/x`, PATH: '${containerEnv:PATH}:/more' }); expect(fillFrom(r.env, { PATH: '/bin' }).PATH).toBe('/bin:/more')
  expect(r.setup).toContain(`'echo' 'it'\\''s'`); expect(r.setup).toMatch(/npm ci[\s\S]*&&[\s\S]*'make' 'all'/)
  expect(r.skips.sort()).toEqual(['${localEnv:HK_SECRET}', '${localEnv:NOPE}', 'build.options', 'initializeCommand', 'mounts', 'privileged', 'runArgs'])
  expect(JSON.stringify(r)).not.toMatch(/hunter2|pwned|net=host/)
  expect(suitable(dir)).toBe('./.devcontainer/devcontainer.json')
  put('Dockerfile', 'FROM node:22'); expect(readRecipe(dir, './.devcontainer/devcontainer.json').digest).not.toBe(r.digest)
})

it('stays in the project, and says what does not work', () => {
  put('.devcontainer/devcontainer.json', { build: { dockerfile: 'Dockerfile', context: '../..' } }); put('.devcontainer/Dockerfile', 'FROM x')
  expect(() => readRecipe(dir, './.devcontainer/devcontainer.json')).toThrow('outside the project')
  symlinkSync('/etc/passwd', path.join(dir, 'Dockerfile')); expect(() => readRecipe(dir, './Dockerfile')).toThrow('outside the project')
  put('.devcontainer.json', { dockerComposeFile: 'compose.yml', service: 'app' })
  expect(recipesIn(dir).map((r) => [r.file, r.problem?.slice(0, 70)])).toEqual([['./.devcontainer/devcontainer.json', expect.stringContaining('outside')], ['./.devcontainer.json', expect.stringContaining('Docker Compose')], ['./Dockerfile', expect.stringContaining('outside')]])
  expect(suitable(dir)).toBeUndefined()
})

it('keeps hidden files from the builder, and completes names for Podman', () => {
  put('.dockerignore', 'node_modules\n!.env')
  expect(ignoreFile({ file: path.join(dir, 'Dockerfile'), context: dir }, [path.join(dir, '.env'), path.join(dir, 'a[1].pem'), '/elsewhere/x']).trim().split('\n')).toEqual(['node_modules', '!.env', '.env', 'a\\[1\\].pem'])
  expect(fullNames('ARG V=1\nFROM --platform=linux/amd64 node:${V} AS Build\nFROM build\nCOPY --from=build /a /a\nCOPY --chown=1 --from=nginx:1 /b /b\nFROM $BASE\nFROM ghcr.io/a/b\nFROM scratch', fullName).split('\n').slice(1))
    .toEqual(['FROM --platform=linux/amd64 docker.io/library/node:${V} AS Build', 'FROM build', 'COPY --from=build /a /a', 'COPY --chown=1 --from=docker.io/library/nginx:1 /b /b', 'FROM $BASE', 'FROM ghcr.io/a/b', 'FROM scratch'])
})

it('finds what listens, and the ports that belong to the servers of the user', () => {
  const row = (at: string, state: string) => `   0: ${at} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000     0        0 1 1`
  expect([...listening(['  sl  local_address', row('0100007F:1F90', '0A'), row('00000000:0050', '0A'), row('0100007F:9999', '01'), row('0B00007F:8888', '0A'), row('00000000000000000000000001000000:1435', '0A'), row('00000000000000000000000000000000:0BB8', '0A')].join('\n'))])
    .toEqual([[8080, '127.0.0.1'], [80, '127.0.0.1'], [5173, '::1'], [3000, '127.0.0.1']])
  expect([...portsIn({ providers: [{ url: 'http://127.0.0.1:8084/v1' }, { url: 'http://host.docker.internal:11434' }], far: 'https://example.com:444' })].sort()).toEqual([11434, 8084, 9222])
})
