import { defineConfig } from 'electron-vite'
import path from 'node:path'
import react from '@vitejs/plugin-react'

/** Inline scripts are only needed by the dev server's hot reload. */
const strictScripts = { name: 'strict-scripts', apply: 'build' as const, transformIndexHtml: (html: string) => html.replace("script-src 'self' 'unsafe-inline'", "script-src 'self'") }

export default defineConfig({
  // Built into Electron, which the bundler does not know.
  main: { build: { rollupOptions: { external: ['original-fs'] } } },
  // Sandboxed preloads must be CommonJS.
  preload: { build: { rollupOptions: { input: { index: path.resolve('src/preload/index.ts'), page: path.resolve('src/preload/page.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: {
    // Elements are made by our own function, which puts texts into the user's language.
    resolve: { alias: [{ find: /^@zeroth\/i18n\/jsx-(?:dev-)?runtime$/, replacement: path.resolve('src/renderer/src/i18n/jsx-runtime.ts') }] },
    plugins: [react({ jsxImportSource: '@zeroth/i18n' }), strictScripts],
  },
})
