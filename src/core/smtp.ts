import { type Socket, connect } from 'node:net'
import { type TLSSocket, connect as secure } from 'node:tls'

export interface MailAccount { host: string; port: number; user: string; password: string; from: string; to: string }
const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`)

/** Sends one plain message, always encrypted on the way to the server. */
export async function sendMail(a: MailAccount, subject: string, text: string): Promise<void> {
  if (/[\r\n<>]/.test(a.from + a.to)) throw new Error('That mail address is not valid.')
  let socket: Socket | TLSSocket = a.port === 465 ? secure({ host: a.host, port: a.port, servername: a.host }) : connect({ host: a.host, port: a.port })
  let buffer = '', wake = () => {}, failed: Error | undefined
  const attach = () => {
    socket.setTimeout(30_000, () => socket.destroy(new Error('The mail server does not answer.')))
    socket.on('data', (d: Buffer) => { buffer += d.toString('utf8'); wake() })
    socket.on('error', (e) => { failed = e; wake() })
    socket.on('close', () => { failed ??= new Error('The mail server ended the connection.'); wake() })
  }
  attach()
  const answer = async (want: number): Promise<string> => {
    for (;;) {
      const m = /^(?:\d{3}-.*\r?\n)*(\d{3})(?: .*)?\r?\n/.exec(buffer)
      if (m) {
        buffer = buffer.slice(m[0].length)
        if (Math.floor(Number(m[1]) / 100) !== want) throw new Error(`The mail server said: ${m[0].trim().slice(0, 300)}`)
        return m[0]
      }
      if (failed) throw failed
      await new Promise<void>((ok) => { wake = ok })
    }
  }
  const say = (line: string, want = 2) => { socket.write(`${line}\r\n`); return answer(want) }
  try {
    await answer(2)
    await say('EHLO zeroth')
    if (a.port !== 465) {
      await say('STARTTLS')
      const plain = socket as Socket
      plain.removeAllListeners()
      socket = secure({ socket: plain, servername: a.host })
      buffer = ''
      attach()
      await new Promise<void>((ok, no) => { (socket as TLSSocket).once('secureConnect', ok); socket.once('error', no) })
      await say('EHLO zeroth')
    }
    if (a.user) await say(`AUTH PLAIN ${Buffer.from(`\0${a.user}\0${a.password}`).toString('base64')}`)
    await say(`MAIL FROM:<${a.from}>`)
    await say(`RCPT TO:<${a.to}>`)
    await say('DATA', 3)
    const body = Buffer.from(text).toString('base64').replace(/.{76}/g, '$&\r\n')
    await say(`From: Zeroth <${a.from}>\r\nTo: <${a.to}>\r\nSubject: ${word(subject.replace(/\s+/g, ' '))}\r\nDate: ${new Date().toUTCString().replace('GMT', '+0000')}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${body}\r\n.`)
    socket.write('QUIT\r\n')
  } finally { socket.end(); socket.unref() }
}
