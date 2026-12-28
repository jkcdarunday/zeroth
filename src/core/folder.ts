import { existsSync } from 'node:fs'
import path from 'node:path'
import { FORMER, ID } from '../shared/brand'

/** The folder of the app in `base`: the one named as today, or an earlier one that holds `sign` when today's does not. */
export function ownFolder(base: string, sign: string, before = '', names: readonly string[] = [ID, ...FORMER]): string {
  return path.join(base, before + (names.find((n) => existsSync(path.join(base, before + n, sign))) ?? names[0]!))
}
