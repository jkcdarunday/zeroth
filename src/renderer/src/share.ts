import { redact } from '../../shared/secrets'
import type { Thread } from '../../shared/types'
import { escape } from './code'
import { markdownHtml } from './Timeline'

export const base64 = (text: string) => btoa(new TextEncoder().encode(text).reduce((s, b) => s + String.fromCharCode(b), ''))

const STYLE = `:root{color-scheme:light dark;--k:#8a3fbf;--s:#2d7d32;--n:#b4540a;--f:#1f5fc4;--t:#0f7a72;--c:#79808a;--line:#8883}
@media(prefers-color-scheme:dark){:root{--k:#c792ea;--s:#a5d6a0;--n:#f0a875;--f:#82b4ff;--t:#7fd1c9;--c:#7d8590}body{background:#181818;color:#f0f0f0}}
body{font:15px/1.6 Inter,system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;overflow-wrap:anywhere}h1{font-size:1.5em}.when{color:#888}
.user{background:#8881;border:1px solid var(--line);border-radius:16px;padding:9px 16px;margin:24px 0 16px auto;width:fit-content;max-width:85%;white-space:pre-wrap}.user img{max-width:260px;display:block;border-radius:8px}
pre{background:#8881;border:1px solid var(--line);border-radius:10px;padding:11px 14px;overflow-x:auto}code{font:12.5px ui-monospace,monospace}.code-head{color:#888;font-size:12px}.code-head button{display:none}
details{color:#888;margin:8px 0}table{border-collapse:collapse}td,th{border:1px solid var(--line);padding:4px 9px}img{max-width:100%}
.hljs-keyword,.hljs-literal{color:var(--k)}.hljs-string,.hljs-regexp{color:var(--s)}.hljs-number,.hljs-attr,.hljs-variable{color:var(--n)}.hljs-title,.hljs-section,.hljs-name{color:var(--f)}.hljs-type,.hljs-built_in,.hljs-meta{color:var(--t)}.hljs-comment{color:var(--c)}`

/** A Markdown document as a page that needs nothing else. */
export const documentPage = (title: string, markdown: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title><style>${STYLE}@media print{body{margin:0;max-width:none;background:#fff;color:#111}}</style></head><body>${markdownHtml(markdown)}</body></html>`

/** The conversation as one page that needs nothing else. Keys, passwords and the name of the user's folder are taken out. */
export function sharePage(t: Thread, withSteps: boolean): string {
  const home = /^(\/(?:home|Users)\/[^/]+|[A-Z]:\\Users\\[^\\]+)/.exec(t.project)?.[0]
  const clean = (s: string) => redact(home ? s.replaceAll(home, '~') : s)
  const out: string[] = []
  let steps: string[] = []
  const flush = () => { if (steps.length) out.push(withSteps ? `<details><summary>${steps.length} step${steps.length > 1 ? 's' : ''}</summary><pre>${steps.join('\n')}</pre></details>` : ''); steps = [] }
  for (const m of t.messages) {
    if (m.role === 'user' && !m.synthetic) { flush(); out.push(`<div class="user">${(m.images ?? []).map((i) => `<img alt="" src="data:${escape(i.mime)};base64,${escape(i.base64)}">`).join('')}${escape(clean(m.text))}</div>`) }
    if (m.role !== 'assistant') continue
    for (const c of m.toolCalls ?? []) steps.push(escape(clean(`${c.name} ${String(c.args.command ?? c.args.path ?? c.args.url ?? '')}`)))
    if (m.text.trim()) { flush(); out.push(`<div>${markdownHtml(clean(m.text))}</div>`) }
  }
  flush()
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="content-security-policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>${escape(clean(t.title))}</title><style>${STYLE}</style></head><body><h1>${escape(clean(t.title))}</h1><p class="when">${new Date(t.createdAt).toLocaleDateString()}</p>${out.join('\n')}</body></html>`
}
