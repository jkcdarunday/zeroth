// Lists the texts of the interface, for translations: node scripts/strings.mjs > file.json
import { readdirSync, readFileSync } from 'node:fs'
import { parseAst } from 'rolldown/parseAst'
import { NAME } from '../src/shared/brand.ts'

const dir = 'src/renderer/src', found = new Set()
const SHOWN = new Set(['title', 'placeholder', 'aria-label', 'label', 'alt', 'note', 'usual', 'unit'])
const NEVER = new Set(['className', 'key', 'type', 'role', 'style', 'value', 'id', 'name', 'href', 'src', 'rel', 'page', 'defaultValue', 'method', 'autoComplete', 'inputMode'])
// Something a person would read: words, and no names of code.
const text = (s) => { const t = s.replace(/\s+/g, ' ').trim(); if (/\p{L}{2}/u.test(t) && !/^(?:Ctrl|Alt|Shift|Meta|Cmd)\+|^F\d+$|^[a-z][\w-]*$|^[\w-]+\.[\w.-]+$|^(?:https?|M\d|[a-z-]+:)|^[#./@&]|[{};]|=>|^\d/.test(t) && t.length < 600) found.add(t) }
const template = (n) => n.quasis.map((q, i) => q.value.cooked + (i < n.expressions.length ? `{${i}}` : '')).join('')
function value(n) {
  if (!n) return
  if (n.type === 'Literal' && typeof n.value === 'string') text(n.value)
  else if (n.type === 'TemplateLiteral') { if (n.expressions.length < 4 && /\p{L}{3}/u.test(n.quasis.map((q) => q.value.cooked).join(''))) text(template(n)) }
  else if (n.type === 'ConditionalExpression') { value(n.consequent); value(n.alternate) }
  else if (n.type === 'LogicalExpression') { value(n.right); if (n.operator !== '&&') value(n.left) }
  else if (n.type === 'JSXExpressionContainer') value(n.expression)
}
function walk(n, file) {
  if (!n || typeof n !== 'object') return
  if (Array.isArray(n)) return n.forEach((x) => walk(x, file))
  if (n.type === 'JSXText') text(n.value)
  if (n.type === 'JSXElement' || n.type === 'JSXFragment') n.children.forEach((c) => value(c))
  if (n.type === 'JSXAttribute') { if (SHOWN.has(n.name.name ?? '')) value(n.value); else if (NEVER.has(n.name.name ?? '')) return walk(n.value?.type === 'JSXExpressionContainer' ? n.value : null, file) }
  // Lists of labels, such as { ask: 'Ask first' } or [['Label', ...]].
  if (n.type === 'Property' && n.value.type === 'Literal' && /^[A-Z]/.test(String(n.value.value))) value(n.value)
  if (n.type === 'ArrayExpression') n.elements.forEach((e) => { if (e?.type === 'Literal' && /^\p{Lu}[\p{L}' ]/u.test(String(e.value))) value(e) })
  if (n.type === 'CallExpression' && /^(?:set(?:Problem|Note|Notice|Said)|confirm|onNote)$/.test(n.callee.name ?? '')) n.arguments.forEach(value)
  for (const [k, v] of Object.entries(n)) if (k !== 'type' && v && typeof v === 'object') walk(v, file)
}
for (const f of readdirSync(dir).filter((f) => /\.tsx?$/.test(f))) walk(parseAst(readFileSync(`${dir}/${f}`, 'utf8'), { lang: f.endsWith('x') ? 'tsx' : 'ts' }).body, f)
// Names of things that are called the same everywhere.
for (const t of ['Claude Code', 'Codex', 'Cursor', 'DuckDuckGo', 'Google', 'Bing', 'Brave Search', 'Startpage', 'Stable Diffusion WebUI', 'whisper.cpp', NAME, 'npm start']) found.delete(t)
console.log(JSON.stringify([...found].sort(), null, 1))
