import { BrowserWindow } from 'electron'

/** A page as a PDF file. Its text came from an agent, so it gets no scripts and no network. */
export async function printPage(html: string): Promise<Buffer> {
  const hidden = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false, partition: 'print' } })
  try {
    hidden.webContents.session.webRequest.onBeforeRequest((d, done) => done({ cancel: !/^(data|blob|devtools):/.test(d.url) }))
    await hidden.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString('base64')}`)
    return await hidden.webContents.printToPDF({ printBackground: true, margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 } })
  } finally { hidden.destroy() }
}
