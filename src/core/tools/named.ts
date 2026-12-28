import { describe, lightTools } from './light'
import type { Tool } from './types'

/** Tools that the user can name with @, as in "@browser". mentions.tsx offers them. */
const NAMED: { names: string[]; tools: RegExp[]; /** For the model. */ means: string; missing: string }[] = [
  { names: ['browser'], tools: [/^browser_/], means: 'your built-in browser, which the user watches. Use the browser_ tools, not web_search, web_read or commands', missing: 'Settings, Browser' },
  { names: ['phone', 'android'], tools: [/^android_/], means: 'the Android phone inside Zeroth. Use the android_ tools. adb does not see this phone, so do not look for it with commands', missing: 'Settings, Android' },
  { names: ['computer', 'desktop'], tools: [/^screen_/], means: "programs on the user's own desktop. Use the screen_ tools", missing: 'Settings, Computer use' },
  // Without a search server the browser asks a search engine.
  { names: ['search'], tools: [/^web_/, /^browser_/], means: 'searching the web. Do that before you answer, and name the pages you used', missing: 'Settings, Configuration' },
]

/** What goes along with a message that names tools. `others` are names that mean something else here, such as MCP servers. */
export function namedTools(text: string, all: Tool[], light: boolean, others: string[] = []): string[] {
  const outside = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, ' '), taken = new Set(others.map((o) => o.toLowerCase()))
  // Not the start of a path, such as @browser/index.ts or @search.ts.
  const said = new Set([...outside.matchAll(/(?:^|[\s(])@([a-z]+)(?![\w/-]|\.\w)/gi)].map((m) => m[1]!.toLowerCase()).filter((n) => !taken.has(n)))
  return NAMED.flatMap(({ names, tools, means, missing }) => {
    const name = names.find((n) => said.has(n))
    if (!name) return []
    const own = tools.map((r) => all.filter((t) => r.test(t.name))).find((x) => x.length)
    if (!own) return [`[With @${name} the user means ${means.split('. ')[0]}. It is not available in this thread. Say so, and that it may be turned on under ${missing}. Do not try to get there in another way.]`]
    const shown = light ? new Set(lightTools(all, { goal: false, planning: false }).map((t) => t.name)) : undefined, hidden = shown ? own.filter((t) => !shown.has(t.name)) : []
    return [`[With @${name} the user means ${means}.${hidden.length ? ` Run these with use_tool, for example {"name": "${hidden[0]!.name}", "arguments": {...}}. Arguments with * are required.]\n\n${hidden.map(describe).join('\n\n')}` : ']'}`]
  })
}
