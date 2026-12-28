import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

const SCANS = 6
/** The text of a PDF, or pictures of its first pages when it has none. */
export async function readPdf(file: File): Promise<{ text?: string; pages: HTMLCanvasElement[]; left: number }> {
  GlobalWorkerOptions.workerSrc = worker
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0 })
  try {
    const doc = await task.promise
    const texts: string[] = []
    for (let n = 1; n <= Math.min(doc.numPages, 500); n++) {
      const { items } = await (await doc.getPage(n)).getTextContent()
      texts.push(items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('').trim())
    }
    if (texts.join('').length > 40 * Math.min(texts.length, 5)) return { text: texts.map((t, i) => `[Page ${i + 1}]\n${t}`).join('\n\n'), pages: [], left: 0 }
    const pages: HTMLCanvasElement[] = []
    for (let n = 1; n <= Math.min(doc.numPages, SCANS); n++) {
      const page = await doc.getPage(n), size = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: Math.min(3, 1400 / Math.max(size.width, size.height)) })
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) })
      await page.render({ canvas, viewport }).promise
      pages.push(canvas)
    }
    return { pages, left: Math.max(0, doc.numPages - SCANS) }
  } finally { await task.destroy() }
}

type Raw = Awaited<ReturnType<typeof getDocument>['promise']>
export interface PdfDoc { raw: Raw; count: number; /** Width by height; pages not looked at yet count as the first one. */ sizes: number[]; close(): Promise<void> }
export async function openPdf(data: Uint8Array): Promise<PdfDoc> {
  GlobalWorkerOptions.workerSrc = worker
  // The worker takes the bytes away, and they are needed again when the view is made anew.
  const task = getDocument({ data: data.slice(), verbosity: 0 }), raw = await task.promise, sizes: number[] = []
  for (let n = 1; n <= Math.min(raw.numPages, 40); n++) { const v = (await raw.getPage(n)).getViewport({ scale: 1 }); sizes.push(v.width / v.height) }
  return { raw, count: raw.numPages, sizes, close: () => task.destroy() }
}
export const pageText = async ({ raw }: PdfDoc, n: number) => (await (await raw.getPage(n)).getTextContent()).items.map((i) => ('str' in i ? i.str + (i.hasEOL ? ' ' : '') : '')).join('')

/** One page, drawn, with its words on top so that they can be selected. */
export async function drawPage({ raw }: PdfDoc, n: number, wide: number, withWords: boolean): Promise<HTMLElement[]> {
  const page = await raw.getPage(n), size = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: Math.min(4000, wide) / size.width })
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) })
  await page.render({ canvas, viewport }).promise
  if (!withWords) return [canvas]
  const words = document.createElement('div')
  words.className = 'textLayer'
  words.style.setProperty('--total-scale-factor', String(1))
  for (const i of (await page.getTextContent()).items) {
    if (!('str' in i) || !i.str) continue
    const [, , c, d, x, y] = i.transform as [number, number, number, number, number, number], tall = Math.hypot(c, d), s = document.createElement('span')
    s.textContent = i.str + (i.hasEOL ? '\n' : '')
    // In parts of the page, so that it fits whatever its width.
    Object.assign(s.style, { left: `${x / size.width * 100}%`, top: `${(size.height - y - tall) / size.height * 100}%`, width: `${i.width / size.width * 100}%`, height: `${tall / size.height * 100}%`, fontSize: `${tall / size.width * 100}cqw` })
    words.append(s)
  }
  return [canvas, words]
}
