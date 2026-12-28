import { readFile } from 'node:fs/promises'
import path from 'node:path'
import helper from '../../build/android/helper.jar?asset'
import film from '../../build/android/video.jar?asset'
import { Phone } from '../core/android/phone'
import { androidTools, noPhone } from '../core/android/tools'
import { runProgram } from '../core/providers/program'
import type { Sight } from '../core/sight'
import type { Tool } from '../core/tools/types'
import type { AndroidFrame } from '../shared/android'
import type { EngineEvent, Settings } from '../shared/types'

interface Deps { /** Whether the window is open. */ seen(): boolean; choose(system: string): Promise<void>; data: string; settings(): Settings; emit(e: EngineEvent): void; frame(f: AndroidFrame): void; title(threadId: string): string | undefined; sight(threadId: string): Sight }

/** Connects the phone with the window and the threads. */
export function openAndroid(d: Deps) {
  const phone = new Phone({
    folder: path.join(d.data, 'android'), settings: () => d.settings().android, choose: d.choose, seen: d.seen,
    // Saving what is open takes longer than the usual patience.
    run: (file, args, env) => runProgram(path.join(d.data, 'running'), file, args, env, 20_000),
    parts: async () => ({ helper: await readFile(helper), video: await readFile(film) }),
    tell: (state) => d.emit({ type: 'android', state }),
  })
  /** The thread whose agent works on it, until its run ends. */
  let holder: string | undefined, wanted = false
  let stopVideo: (() => void) | undefined
  const endVideo = () => { const stop = stopVideo; stopVideo = undefined; stop?.() }
  const tools = new Map<string, Tool[]>()
  const missing = noPhone(() => phone.lacks, (threadId) => d.emit({ type: 'android-activity', threadId }))
  return {
    phone,
    tools(id: string): Tool[] {
      const { on } = d.settings().android
      if (on === false) return []
      if (!on || !phone.available) return [missing]
      const key = `${id} ${d.settings().android.shell}`
      let own = tools.get(key)
      if (!own) tools.set(key, (own = androidTools(phone, () => d.sight(id), d.settings().android.shell, {
        hold: (who) => { if (holder && holder !== who) return d.title(holder) ?? 'one in the background'; if (!holder) d.emit({ type: 'android-activity', threadId: who }); holder = who; return undefined },
        hand: (threadId, hand) => d.emit({ type: 'android-hand', threadId, hand }),
      })))
      return own
    },
    release(id: string) { if (holder === id) holder = undefined },
    forget(id: string) { for (const k of tools.keys()) if (k.startsWith(`${id} `)) tools.delete(k); if (holder === id) holder = undefined },
    async watch(on: boolean, sound: boolean) {
      wanted = on; endVideo()
      if (!on || !phone.on) return
      const ends: (() => void)[] = [], stop = () => { for (const end of ends.splice(0)) end(); if (stopVideo === stop) stopVideo = undefined }
      stopVideo = stop
      try { ends.push(await phone.watch(d.frame, stop)) } catch (e) { stop(); throw e }
      // It can be closed again before the first picture came.
      if (!wanted || stopVideo !== stop) return stop()
      // Without sound the phone can still be seen.
      if (sound) await phone.watch(d.frame, () => {}, true).then((end) => { if (stopVideo === stop) ends.push(end); else end() }, () => {})
    },
    close: () => { wanted = false; endVideo(); return phone.stop() },
  }
}
