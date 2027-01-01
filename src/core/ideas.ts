import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import type { Suggestion } from '../shared/types'

/** First messages for a chat without a project. */
export const FOR_CHATS: Suggestion[] = [
  { label: 'Look something up on the web', text: 'Research this on the web, compare several sources and give their addresses: ' },
  { label: 'Make a document', text: 'Make a document with me. Ask me first what it is for and who reads it.' },
  { label: 'Explain something', text: 'Explain this to me step by step, and ask in between whether it is clear: ' },
]

const SKIP = /^(\.|node_modules|dist|build|out|target|vendor|venv|__pycache__)/, CODE = /\.(tsx?|jsx?|py|go|rs|java|kt|c|cc|cpp|h|cs|rb|php|swift|vue|svelte)$/
/** First messages that fit what lies in a project. Looks at few files, since it runs whenever a new thread is shown. */
export async function fromFiles(folder: string): Promise<Suggestion[]> {
  const list: Suggestion[] = [], top = await readdir(folder).catch(() => [] as string[])
  const scripts = top.includes('package.json') ? await readFile(path.join(folder, 'package.json'), 'utf8').then((t) => (JSON.parse(t) as { scripts?: Record<string, string> }).scripts ?? {}, () => ({})) : {}
  const tests = 'test' in scripts ? 'npm test' : top.includes('Cargo.toml') ? 'cargo test' : top.includes('go.mod') ? 'go test ./...' : top.includes('pytest.ini') || top.includes('conftest.py') ? 'pytest' : ''
  if (tests) list.push({ label: 'Run the tests and mend what fails', text: `Run the tests with \`${tests}\`. If something fails, find the cause and mend it.` })
  const marks = await open(folder)
  if (marks.length) list.push({ label: `Work on a note in ${path.basename(marks[0]!.file)}`, text: `There is this note in ${marks[0]!.file}:${marks[0]!.line}: "${marks[0]!.text}". See whether it still holds, and do what it asks for.` })
  if (!top.some((f) => /^readme/i.test(f))) list.push({ label: 'Write a README', text: 'Read this project and write a README.md: what it is for, how to set it up and how to use it.' })
  const data = top.find((f) => /\.(csv|xlsx|tsv)$/i.test(f))
  if (data) list.push({ label: `Look into ${data.slice(0, 40)}`, text: `Look at ${data}, tell me what is in it and show me what stands out, with a chart.` })
  return list.slice(0, 2)
}

/** The first notes such as TODO in the code. */
async function open(folder: string) {
  const found: { file: string; line: number; text: string }[] = [], rest = ['']
  for (let looked = 0; rest.length && looked < 150 && !found.length;) {
    const at = rest.shift()!
    for (const e of await readdir(path.join(folder, at), { withFileTypes: true }).catch(() => [])) {
      if (SKIP.test(e.name)) continue
      const file = path.join(at, e.name)
      if (e.isDirectory()) { rest.push(file); continue }
      if (!e.isFile() || !CODE.test(e.name) || ++looked > 150) continue
      const rows = (await readFile(path.join(folder, file), 'utf8').catch(() => '')).slice(0, 200_000).split('\n'), i = rows.findIndex((r) => /(\/\/|#|\/?\*)\s*(TODO|FIXME)\b/.test(r))
      if (i >= 0) { found.push({ file, line: i + 1, text: rows[i]!.replace(/^.*?(TODO|FIXME)/, '$1').trim().slice(0, 160) }); break }
    }
  }
  return found
}
