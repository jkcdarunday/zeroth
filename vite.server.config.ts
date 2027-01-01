import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { defineConfig } from 'vite'

const helper = 'build/native/zeroth-run.exe'

/** One file that runs on other machines with nothing but Node. */
export default defineConfig({
  resolve: { alias: { 'node-pty': path.resolve('src/server/pty.ts') } },
  // Windows has no program that gives others a terminal, so ours comes along; see src/server/remote.ts.
  define: { __RUNNER__: JSON.stringify(existsSync(helper) ? deflateRawSync(readFileSync(helper), { level: 9 }).toString('base64') : '') },
  // Has native parts, which only the installed app brings along.
  ssr: { noExternal: true, external: ['hyperdht', 'blind-relay'] },
  build: { ssr: 'src/server/index.ts', outDir: 'out/server', target: 'node22', minify: true, rollupOptions: { output: { entryFileNames: 'index.mjs', inlineDynamicImports: true } } },
})
