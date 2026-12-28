import { configDefaults, defineConfig } from 'vitest/config'

// Downloaded projects in there bring tests of their own.
export default defineConfig({ test: { exclude: [...configDefaults.exclude, 'local/**', '.artifacts/**', 'release/**'] } })
