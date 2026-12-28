import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { type ToolContext, str } from './types'
import { authorizeWrite } from './workspace'

/** For tools that show the model a picture. */
export const SAVE = { type: 'string', description: 'Also save the picture in full size as this PNG file in the workspace, such as shots/login.png' }

/** Settles where the picture goes before it is taken, since the user may have to be asked. What comes back writes it, and says so. */
export async function toSave(ctx: ToolContext, args: Record<string, unknown>, of: string): Promise<((png: Buffer) => Promise<string>) | undefined> {
  if (args.save === undefined || args.save === '') return undefined
  const name = str(args, 'save'), end = path.extname(name).toLowerCase()
  if (end && end !== '.png') throw new Error('Pictures are saved as PNG. Give save a name that ends with .png.')
  const { abs, rel } = await authorizeWrite(ctx, end ? name : `${name}.png`, `A picture of ${of}`)
  return async (png) => {
    await mkdir(path.dirname(abs), { recursive: true }); await writeFile(abs, png)
    // Width and height stand at the start of every PNG.
    return `Saved as ${rel} (${png.readUInt32BE(16)}x${png.readUInt32BE(20)}). `
  }
}
