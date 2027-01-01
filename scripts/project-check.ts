// Makes a project by its name and deletes it with its folder, in the place and the trash of the system. For windows-check.ts and mac-check.ts.
import { existsSync, readFileSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { Page } from 'playwright-core'

const name = `Kestrel trial ${Date.now()}`, home = path.join(homedir(), 'Zeroth'), folder = path.join(home, name)

/** Where the trash keeps the folder. On Windows a small file next to it says where it came from. */
function inTrash(): string[] | undefined {
  if (process.platform === 'darwin') { const at = path.join(homedir(), '.Trash', name); try { statSync(at); return [at] } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EPERM') return undefined; return [] } }
  const bin = path.join(path.parse(homedir()).root, '$Recycle.Bin'), list = (d: string) => { try { return readdirSync(d) } catch { return [] } }
  return list(bin).flatMap((sid) => list(path.join(bin, sid)).filter((f) => f.startsWith('$I')).map((f) => path.join(bin, sid, f))).filter((f) => { try { return readFileSync(f).toString('utf16le').includes(name) } catch { return false } }).flatMap((f) => [f, path.join(path.dirname(f), path.basename(f).replace('$I', '$R'))])
}

export async function projectStep(page: Page, shot: (name: string) => Promise<unknown>): Promise<string> {
  await page.locator('.sidebar').getByRole('button', { name: 'Create project' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill(name); await page.keyboard.press('Enter')
  await page.locator('.start-strip').getByText(name).waitFor()
  if (!existsSync(path.join(folder, '.git'))) throw new Error(`no repository in ${folder}: ${existsSync(folder) ? readdirSync(folder) : 'no folder'}`)
  writeFileSync(path.join(folder, 'note.txt'), 'kept')
  await page.locator('.project-row', { hasText: name }).click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Remove project' }).click()
  const dialog = page.getByRole('alertdialog', { name: 'Remove project' })
  await dialog.getByRole('checkbox', { name: 'Also delete the folder' }).check(); await dialog.getByText('1 changed file is not committed.').waitFor(); await shot('remove-project')
  await dialog.getByRole('button', { name: 'Remove and delete the folder' }).click()
  await page.getByText('Its folder is in the trash.').waitFor().catch(async () => { throw new Error(`the window says: ${await dialog.innerText().catch(() => 'nothing')}`) })
  if (existsSync(folder)) throw new Error('the folder is still there')
  const kept = inTrash(), file = kept?.at(-1) && path.join(kept.at(-1)!, 'note.txt')
  if (kept && !(file && existsSync(file) && readFileSync(file, 'utf8') === 'kept')) throw new Error(`not in the trash: ${kept}`)
  // Only what this made.
  for (const f of kept ?? []) rmSync(f, { recursive: true, force: true })
  try { rmdirSync(home) } catch {}
  return kept ? 'found in the trash' : 'gone from its place; macOS does not let this check look into the trash'
}
