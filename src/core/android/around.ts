import { connect } from 'node:net'
import type { ToolContext } from '../tools/types'

/** Where the phone inside Zeroth answers adb, while it runs. */
let port = 0
export const phoneAt = (p: number) => { port = p }

/** What the usual adb of this computer is connected to. It is only asked when it runs, and never started. */
const connected = (at = 5037) => new Promise<string>((ok) => {
  let said = ''
  const s = connect(at, '127.0.0.1', () => s.write('000chost:devices')).on('data', (d) => { said += d }).on('error', () => ok('')).on('close', () => ok(said)).setTimeout(1000, () => s.destroy())
})

/** Whether a command would use the phone inside Zeroth with adb, which knows nothing of the apps the user allowed. Commands can hide it, so this only catches what is not meant to. */
export async function goesAround(command: string, devices: () => Promise<string> = connected): Promise<boolean> {
  if (!port || !/\b(adb|scrcpy)\b/i.test(command)) return false
  const own = new RegExp(`(?::${port}|\\bemulator-${port - 1})\\b`)
  if (own.test(command)) return true
  // A device that is named is another one. Without a name it is whatever is connected.
  if (/\s(-s|--serial)[\s=]*\S/.test(command)) return false
  return own.test(await devices())
}

const told = new Set<string>()
/** Points to the tools of the phone first. An agent that still wants adb needs the user, not the model that approves for them. */
export async function askForAdb(ctx: ToolContext, command: string, reason: string) {
  const session = { key: 'adb on the phone', label: 'Allow adb on this phone in this thread' }
  if (ctx.remembered(session.key)) return
  if (!told.has(ctx.threadId)) {
    told.add(ctx.threadId)
    throw new Error('This would use the phone inside Zeroth with adb. Use the android_ tools instead: android_look, android_open, android_file to copy files, android_app to install, android_shell for commands. Only if none of them can do it, run this again with a reason; the user is asked then.')
  }
  await ctx.approve('Use adb on the phone in Zeroth', `${command}${reason}\n\nadb reaches every app on that phone, also those you have not allowed.`, { always: true, session })
}
