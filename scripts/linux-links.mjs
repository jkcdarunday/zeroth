// The packages for Linux link the command "zeroth" to the program with the window, which needs a display. It is to be the launcher of build/cli.
// Their scripts are otherwise those of electron-builder, so that they stay current with it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

mkdirSync('build/native', { recursive: true })
for (const name of ['after-install.tpl', 'after-remove.tpl']) {
  const text = readFileSync(`node_modules/app-builder-lib/templates/linux/${name}`, 'utf8'), at = "/opt/${sanitizedProductName}/${executable}'"
  if (!text.includes(at)) throw new Error(`${name} of electron-builder is not as it was. See scripts/linux-links.mjs.`)
  writeFileSync(`build/native/${name}`, text.replaceAll(at, "/opt/${sanitizedProductName}/resources/bin/${executable}'"))
}
