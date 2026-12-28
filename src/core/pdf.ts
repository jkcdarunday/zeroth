/** The text of a PDF, page by page. The library is large, so it is loaded only when needed. */
export async function pdfText(data: Uint8Array): Promise<string[]> {
  // Its own thread needs a file next to it, which the single file on SSH machines does not have.
  ;(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs')
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.min.mjs') as typeof import('pdfjs-dist')
  const task = getDocument({ data: new Uint8Array(data), verbosity: 0, disableFontFace: true, useSystemFonts: false, isEvalSupported: false } as Parameters<typeof getDocument>[0])
  try {
    const doc = await task.promise
    const pages: string[] = []
    for (let n = 1; n <= Math.min(doc.numPages, 500); n++) pages.push(textOf(await (await doc.getPage(n)).getTextContent()))
    return pages
  } finally { await task.destroy() }
}
const textOf = (c: { items: object[] }) => (c.items as { str?: string; hasEOL?: boolean }[]).map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join('').trim()
