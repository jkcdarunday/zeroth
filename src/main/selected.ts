import path from 'node:path'
import { ClipboardItem, clipboard } from 'electron'
import { helperProgram } from './desktopHelper'

let ask: ReturnType<typeof helperProgram> | undefined
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** What is selected in the program in front. Linux keeps that by itself; elsewhere the program is asked to copy it, and the clipboard gets back what it had. */
export async function selectedText(): Promise<string> {
  if (process.platform === 'linux') return (await clipboard.selection.readText()).trim()
  const windows = process.platform === 'win32', had = await clipboard.read(), kept: Record<string, Blob> = {}
  for (const item of had) for (const t of item.types) if (/^(text|image)\//.test(t) && t !== 'text/uri-list') { const b = await item.getType(t).catch(() => undefined); if (b instanceof Blob) kept[t] ??= b }
  const some = Object.keys(kept).length > 0
  if (!some && had.some((x) => x.types.length)) throw new Error('The clipboard holds something that would be lost, such as files. Copy the text yourself and paste it here.')
  ask ??= helperProgram(path.join(process.resourcesPath, windows ? 'desktop-windows.exe' : 'desktop-mac'))
  if (!windows) await ask('trusted').then((l) => { if (l[0] === '0') throw new Error() }).catch(() => { throw new Error('macOS lets Zeroth copy from other programs only when it is switched on in System Settings, Privacy & Security, Accessibility.') })
  clipboard.clear()
  try {
    // The key C with Command, without the keys of the shortcut that are still held.
    await ask(windows ? 'copy' : 'press 8 1048576 99')
    let text = ''
    for (let i = 0; i < 15 && !text; i++) { await wait(40); text = await clipboard.readText() }
    return text.trim()
  } finally { if (some) await clipboard.write([new ClipboardItem(kept)]); else clipboard.clear() }
}
