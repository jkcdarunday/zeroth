// The packages for Linux link the command "zeroth" to the program with the window, which needs a display. It is to be the launcher of build/cli.
// Their scripts are otherwise those of electron-builder, so that they stay current with it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const { name: program } = JSON.parse(readFileSync('package.json', 'utf8'))
mkdirSync('build/native', { recursive: true })
for (const name of ['after-install.tpl', 'after-remove.tpl']) {
  const text = readFileSync(`node_modules/app-builder-lib/templates/linux/${name}`, 'utf8'), at = "/opt/${sanitizedProductName}/${executable}'"
  if (!text.includes(at) || !text.startsWith('#!/bin/bash\n')) throw new Error(`${name} of electron-builder is not as it was. See scripts/linux-links.mjs.`)
  let own = text.replaceAll(at, "/opt/${sanitizedProductName}/resources/bin/${executable}'")
  // An update runs this for the version that goes: rpm after the new one is in place, with the number of versions that stay, dpkg before.
  if (name === 'after-remove.tpl') own = own.replace('\n', '\ncase "$1" in [1-9]|upgrade) exit 0 ;; esac\n')
  writeFileSync(`build/native/${name}`, own)
  // Versions up to 0.0.3 took the links of the new one away. rpm runs this one last of all, which puts them back. Nothing fills in its names.
  if (name === 'after-install.tpl') {
    const last = own.replaceAll('${sanitizedProductName}', program).replaceAll('${executable}', program)
    if (last.includes('/${') || last.includes("'${")) throw new Error('There are new names to fill in. See scripts/linux-links.mjs.')
    writeFileSync('build/native/rpm-last.sh', last)
  }
}
