import { existsSync } from 'node:fs'
import path from 'node:path'

const KNOWN: [name: string, program: string, args: string, mac?: string][] = [
  ['VS Code', 'code', '-g {file}:{line}', 'Visual Studio Code'], ['VSCodium', 'codium', '-g {file}:{line}', 'VSCodium'], ['Cursor', 'cursor', '-g {file}:{line}', 'Cursor'], ['Windsurf', 'windsurf', '-g {file}:{line}', 'Windsurf'],
  ['Zed', 'zed', '{file}:{line}', 'Zed'], ['Zed', 'zeditor', '{file}:{line}'], ['Sublime Text', 'subl', '{file}:{line}', 'Sublime Text'], ['IntelliJ IDEA', 'idea', '--line {line} {file}', 'IntelliJ IDEA'], ['PyCharm', 'pycharm', '--line {line} {file}', 'PyCharm'],
  ['WebStorm', 'webstorm', '--line {line} {file}', 'WebStorm'], ['GoLand', 'goland', '--line {line} {file}', 'GoLand'], ['Kate', 'kate', '-l {line} {file}'], ['GNOME Text Editor', 'gnome-text-editor', '{file}'], ['gedit', 'gedit', '+{line} {file}'], ['Mousepad', 'mousepad', '{file}'],
  ['Geany', 'geany', '-l {line} {file}'], ['Emacs', 'emacs', '+{line} {file}'], ['Neovide', 'neovide', '{file}'], ['GVim', 'gvim', '+{line} {file}'], ['Notepad++', 'notepad++', '-n{line} {file}'], ['LibreOffice', 'soffice', '{file}', 'LibreOffice'], ['GIMP', 'gimp', '{file}', 'GIMP'], ['Inkscape', 'inkscape', '{file}', 'Inkscape'],
]
export interface Opener { name: string; command: string }

/** Programs on this computer that can show a file. */
export function openers(): Opener[] {
  const win = process.platform === 'win32', dirs = (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean)
  const seen = new Set<string>()
  return KNOWN.flatMap(([name, program, args, app]) => {
    if (seen.has(name)) return []
    const there = dirs.some((d) => (win ? ['.exe', '.cmd'] : ['']).some((x) => existsSync(path.join(d, program + x))))
    const onMac = !there && process.platform === 'darwin' && app && existsSync(`/Applications/${app}.app`)
    if (!there && !onMac) return []
    seen.add(name)
    return [{ name, command: there ? `${program} ${args}` : `open -a "${app}" {file}` }]
  })
}
