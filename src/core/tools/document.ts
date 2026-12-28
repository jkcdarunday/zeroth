import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { marked } from 'marked'
import { type Picture, type Sheet, makeDocx, makePptx, makeXlsx } from '../../shared/ooxml'
import { locate } from './paths'
import { type Tool, clip } from './types'
import { authorizeWrite } from './workspace'

/** Size of a PNG or JPEG, from its header. */
export function pictureOf(data: Buffer): Picture | undefined {
  if (data.subarray(1, 4).toString() === 'PNG') return { data, type: 'png', width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
  if (data[0] !== 0xff || data[1] !== 0xd8) return undefined
  for (let at = 2; at + 9 < data.length;) {
    const kind = data[at + 1]!
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) return { data, type: 'jpeg', height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) }
    at += 2 + data.readUInt16BE(at + 2)
  }
  return undefined
}
const PAGE = `body{font:11pt/1.5 Calibri,Carlito,"Segoe UI",sans-serif;color:#1b2233}h1{font-size:20pt}h2{font-size:15pt}h3{font-size:12.5pt}h1,h2,h3{color:#1f2a44;break-after:avoid}table{border-collapse:collapse;width:100%}td,th{border:1px solid #c5cbd6;padding:4px 8px;text-align:left}th{background:#eef1f5}pre{background:#f4f5f7;padding:8px 12px;white-space:pre-wrap}code{font-family:Consolas,"DejaVu Sans Mono",monospace;font-size:9.5pt}blockquote{border-left:3px solid #c5cbd6;margin-left:0;padding-left:14px;color:#555}img{max-width:100%}tr,img,pre{break-inside:avoid}.page-break{break-after:page}`

export const documentTool = (pdf?: (html: string) => Promise<Buffer>): Tool => ({
  name: 'make_document',
  description: 'Write a Word, PowerPoint, Excel or PDF file; the ending of the path decides which. For .docx, .pdf and .pptx give "content" in Markdown, with tables and pictures from the workspace as ![alt](file.png). In .pptx every # or ## heading starts a slide. For .xlsx give "sheets".',
  parameters: {
    type: 'object', required: ['path'],
    properties: {
      path: { type: 'string', description: 'Path in the workspace, ending in .docx, .pdf, .pptx or .xlsx' }, content: { type: 'string', description: 'The text in Markdown' },
      sheets: { type: 'array', description: 'Rows of cells; the first row is the header. Text beginning with = is a formula, as in "=SUM(B2:B9)"', items: { type: 'object', properties: { name: { type: 'string' }, rows: { type: 'array', items: { type: 'array', items: {} } } }, required: ['rows'] } },
      color: { type: 'string', description: 'Main color of slides, such as #2F5FD0' },
    },
  },
  async run(args, ctx) {
    const target = String(args.path ?? ''), kind = path.extname(target).toLowerCase(), content = typeof args.content === 'string' ? args.content : ''
    if (!['.docx', '.pdf', '.pptx', '.xlsx'].includes(kind)) throw new Error('The path must end in .docx, .pdf, .pptx or .xlsx.')
    let sheets = args.sheets
    if (typeof sheets === 'string') { try { sheets = JSON.parse(sheets) } catch { throw new Error('"sheets" must be a list.') } }
    if (kind === '.xlsx' ? !Array.isArray(sheets) : !content.trim()) throw new Error(kind === '.xlsx' ? 'Give "sheets".' : 'Give "content".')
    if (kind === '.pdf' && !pdf) throw new Error('PDF files can be made only in the desktop app. Make a .docx instead.')
    const missing: string[] = []
    const find = async (name: string) => {
      const { abs, inside } = await locate(ctx.workspace, decodeURIComponent(name), ctx.folders).catch(() => ({ abs: '', inside: false }))
      const pic = inside && ctx.access(abs) !== 'none' ? await readFile(abs).then(pictureOf, () => undefined) : undefined
      if (!pic) missing.push(name)
      return pic
    }
    const { abs, rel } = await authorizeWrite(ctx, target, clip(kind === '.xlsx' ? JSON.stringify(sheets, null, 1) : content, 6000))
    const title = /^#\s+(.+)$/m.exec(content)?.[1] ?? path.basename(rel, kind)
    let data: Uint8Array
    if (kind === '.docx') data = await makeDocx(content, title, find)
    else if (kind === '.pptx') data = await makePptx(content, title, find, typeof args.color === 'string' ? args.color : undefined)
    else if (kind === '.xlsx') data = await makeXlsx(sheets as Sheet[])
    else {
      const tokens = marked.lexer(content), jobs: Promise<void>[] = []
      marked.walkTokens(tokens, (t) => { if (t.type === 'image') jobs.push(find(t.href).then((p) => { t.href = p ? `data:image/${p.type};base64,${Buffer.from(p.data).toString('base64')}` : '' })) })
      await Promise.all(jobs)
      data = await pdf!(`<!doctype html><meta charset="utf-8"><title>${title.replace(/[<&]/g, ' ')}</title><style>${PAGE}</style>${marked.parser(tokens)}`)
    }
    await mkdir(path.dirname(abs), { recursive: true })
    await writeFile(abs, data)
    return { text: `Wrote ${rel} (${Math.ceil(data.length / 1024)} KB). The user can open it in the side panel.${missing.length ? ` These pictures were not found, or are neither PNG nor JPEG: ${missing.join(', ')}` : ''}` }
  },
})
