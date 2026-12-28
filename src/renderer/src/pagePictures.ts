import { api } from './api'

/** Kept pictures are shown as data, and written as the names of their files. */
export const known = new Map<string, string>()
export async function withPictures(id: string, text: string): Promise<string> {
  for (const [, name] of text.matchAll(/\]\(([0-9a-f]{16}\.(?:png|jpeg))\)/g)) if (![...known.values()].includes(name!)) { const data = await api.pagePicture(id, name!); if (data) known.set(data, name!) }
  let out = text
  for (const [data, name] of known) out = out.replaceAll(`](${name})`, `](${data})`)
  return out
}
export const withoutPictures = (text: string) => { let out = text; for (const [data, name] of known) out = out.replaceAll(data, name); return out }
/** The same without asking for pictures that are not known yet. */
export const shown = (text: string) => { let out = text; for (const [data, name] of known) out = out.replaceAll(`](${name})`, `](${data})`); return out }
