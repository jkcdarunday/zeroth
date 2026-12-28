import { cpSync } from 'node:fs'
import { defineConfig } from 'vite'

/** The extension for VS Code and its relatives. It carries the same pages as the app. */
export default defineConfig({
  ssr: { noExternal: true, external: ['vscode'] },
  build: { ssr: 'editor/src/extension.ts', outDir: 'editor/dist', emptyOutDir: true, target: 'node20', minify: true, rollupOptions: { external: ['vscode'], output: { format: 'cjs', entryFileNames: 'extension.cjs' } } },
  plugins: [{ name: 'pages', closeBundle: () => cpSync('out/renderer', 'editor/dist/ui', { recursive: true }) }],
})
