import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import texts from '../renderer/src/i18n/texts.json'

const CODE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/
const BATCH = 60
const holes = (s: string) => [...s.matchAll(/\{\d\}/g)].map((m) => m[0]).sort().join()

/** Interface texts in languages that the user's model wrote. They are files, which the user can correct. */
export class Languages {
  constructor(private dir: string) {}
  private file = (code: string) => { if (!CODE.test(code)) throw new Error(`"${code}" is not a language code such as fr or pt-BR.`); return path.join(this.dir, `${code}.json`) }
  list = async () => (await readdir(this.dir).catch(() => [])).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
  read = async (code: string): Promise<Record<string, string> | undefined> => readFile(this.file(code), 'utf8').then((t) => JSON.parse(t), () => undefined)

  /** Goes on where it stopped before, and translates only what is new after an update. */
  async make(code: string, name: string, ask: (system: string, prompt: string) => Promise<string>, progress: (done: number, all: number) => void): Promise<number> {
    const words = (await this.read(code)) ?? {}, file = this.file(code)
    await mkdir(this.dir, { recursive: true })
    const left = (texts as string[]).filter((t) => !words[t])
    const system = `You translate the interface of a desktop program for software developers from English to ${name}. You get numbered texts and reply with the same numbers and the translations, one per line, and nothing else. Keep buttons short. Keep {0}, {1}, names of programs, commands, file names and key names as they are. Address the user politely but plainly.`
    for (let i = 0; i < left.length; i += BATCH) {
      progress(i, left.length)
      const part = left.slice(i, i + BATCH), reply = await ask(system, part.map((t, n) => `${n + 1}. ${t}`).join('\n'))
      for (const line of reply.split('\n')) {
        const m = /^\s*(\d+)[.)]\s*(.+?)\s*$/.exec(line), from = m && part[Number(m[1]) - 1]
        // A text that lost its gaps would show the wrong things.
        if (from && holes(from) === holes(m[2]!)) words[from] = m[2]!
      }
      await writeFile(file, JSON.stringify(words, null, 1))
    }
    progress(left.length, left.length)
    return (texts as string[]).filter((t) => words[t]).length
  }
}
