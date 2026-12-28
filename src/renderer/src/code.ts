import hljs from 'highlight.js/lib/common'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import elixir from 'highlight.js/lib/languages/elixir'
import haskell from 'highlight.js/lib/languages/haskell'
import latex from 'highlight.js/lib/languages/latex'
import nix from 'highlight.js/lib/languages/nix'
import powershell from 'highlight.js/lib/languages/powershell'
import protobuf from 'highlight.js/lib/languages/protobuf'
import scala from 'highlight.js/lib/languages/scala'
import dart from 'highlight.js/lib/languages/dart'

for (const [k, v] of Object.entries({ dockerfile, elixir, haskell, latex, nix, powershell, protobuf, scala, dart })) hljs.registerLanguage(k, v)

const BY_END: Record<string, string> = {
  mjs: 'javascript', cjs: 'javascript', mts: 'typescript', cts: 'typescript', vue: 'xml', svelte: 'xml', svg: 'xml', htm: 'xml', plist: 'xml', toml: 'ini', conf: 'ini', env: 'ini', cfg: 'ini', lock: 'yaml', jsonc: 'json', json5: 'json', jsonl: 'json',
  h: 'c', hh: 'cpp', hpp: 'cpp', cc: 'cpp', bash: 'bash', zsh: 'bash', fish: 'bash', ps1: 'powershell', proto: 'protobuf', tex: 'latex', sty: 'latex', bib: 'latex', ex: 'elixir', exs: 'elixir', hs: 'haskell', sbt: 'scala', gradle: 'kotlin', mdx: 'markdown',
}
const BY_NAME: Record<string, string> = { dockerfile: 'dockerfile', containerfile: 'dockerfile', makefile: 'makefile', 'cmakelists.txt': 'makefile', '.bashrc': 'bash', '.zshrc': 'bash', '.gitconfig': 'ini', '.editorconfig': 'ini', gemfile: 'ruby', rakefile: 'ruby' }
export function langOf(file: string): string | undefined {
  const name = file.split(/[\\/]/).pop()!.toLowerCase(), end = name.split('.').pop()!
  const lang = BY_NAME[name] ?? BY_END[end] ?? end
  return hljs.getLanguage(lang) ? lang : undefined
}
/** How a language is written out, such as Python for py. */
export const langName = (lang: string) => hljs.getLanguage(lang)?.name?.split(',')[0] ?? lang

export const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
const kept = new Map<string, string>()
/** The code as HTML with marks for colours. Unknown languages, and what is very long, stay plain. */
export function paint(code: string, lang?: string): string {
  if (!lang || code.length > 400_000 || !hljs.getLanguage(lang)) return escape(code)
  const key = `${lang}\n${code}`, hit = kept.get(key)
  if (hit !== undefined) return hit
  const html = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
  kept.set(key, html)
  if (kept.size > 300) kept.delete(kept.keys().next().value!)
  return html
}
/** The same by line. A mark that spans several lines is opened again on each. */
export function paintLines(code: string, lang?: string): string[] {
  const open: string[] = []
  return paint(code, lang).split('\n').map((line) => {
    const start = open.join('')
    for (const [tag] of line.matchAll(/<span[^>]*>|<\/span>/g)) if (tag === '</span>') open.pop(); else open.push(tag)
    return start + line + '</span>'.repeat(open.length)
  })
}
/** Parts of two versions of a line that differ, as ranges in each. */
export function wordsChanged(a: string, b: string): [[number, number], [number, number]] | undefined {
  let from = 0
  while (from < a.length && from < b.length && a[from] === b[from]) from++
  let end = 0
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  // Lines with little in common are simply different.
  if (from + end < Math.max(a.length, b.length) * 0.3) return
  return [[from, a.length - end], [from, b.length - end]]
}
/** Puts a mark around a range of the visible text of painted code. */
export function markRange(html: string, from: number, to: number): string {
  if (to <= from) return html
  let at = 0, out = '', on = false
  for (const [piece] of html.matchAll(/<[^>]*>|&#?\w+;|[^<&]/g)) {
    if (piece[0] === '<') { out += on ? `</mark>${piece}<mark>` : piece; continue }
    if (at === from) { out += '<mark>'; on = true }
    if (at === to) { out += '</mark>'; on = false }
    out += piece
    at++
  }
  return (on ? `${out}</mark>` : out).replaceAll('<mark></mark>', '')
}
