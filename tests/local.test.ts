import { expect, it } from 'vitest'
import { modelMessages } from '../src/core/context'
import { describe as about, lightTools, unwrap } from '../src/core/tools/light'
import { namedTools } from '../src/core/tools/named'
import { closest, find } from '../src/core/tools/match'
import type { Tool } from '../src/core/tools/types'
import type { Thread } from '../src/shared/types'

const apply = (file: string, old: string, fresh: string) => { const { found, how } = find(file, old, fresh); return found.length === 1 ? { how, text: file.slice(0, found[0]!.start) + found[0]!.text + file.slice(found[0]!.end) } : found.length }

it('finds text to edit when a model gets small things wrong, and never guesses', () => {
  const file = 'def a():\n    if x:\n        return "one"  \n    return 2\n'
  expect(apply(file, 'return 2', 'return 3')).toEqual({ how: undefined, text: file.replace('2', '3') })
  // Indentation, with new lines moved along.
  expect(apply(file, 'if x:\n    return “one”', 'if y:\n    log()\n    return "two"')).toEqual({ how: 'indentation', text: 'def a():\n    if y:\n        log()\n        return "two"\n    return 2\n' })
  // The numbers of read_file.
  expect(apply(file, '3\t        return "one"  \n4\t    return 2', '3\t        return "one"\n4\t    return 5')).toMatchObject({ how: 'line numbers', text: 'def a():\n    if x:\n        return "one"\n    return 5\n' })
  expect(apply(file, '        return "one"\n    return 2\n', '        return 1\n    return 2\n')).toMatchObject({ text: 'def a():\n    if x:\n        return 1\n    return 2\n' })
  expect(apply('a = 1\r\nb = 2\r\n', 'a = 1\nb = 2', 'a = 1\nb = 3\nc = 4')).toMatchObject({ how: 'line endings', text: 'a = 1\r\nb = 3\r\nc = 4\r\n' })
  // Tabs in the file, spaces from the model.
  expect(apply('{\n\tif (a) {\n\t\tgo()\n\t}\n}', '    if (a) {\n        go()\n    }', '    if (b) {\n        go()\n    }')).toMatchObject({ text: '{\n\tif (b) {\n\t\tgo()\n\t}\n}' })
  // Two places are for the model to tell apart.
  expect(apply('  foo(bar)\n    foo(bar)\n', '      foo(bar)', 'x')).toBe(2)
  expect(apply(file, 'return 7', 'x')).toBe(0)
  expect(apply('}\n  }\n', '    }', 'x')).toBe(0)
})
it('shows the closest text when nothing fits', () => {
  const file = Array.from({ length: 40 }, (_, i) => `line number ${i} of the file`).join('\n').replace('line number 20 of the file', 'const total = items.reduce(sum, 0)')
  expect(closest(file, 'const total = items.reduce(add, 0);')).toMatchObject({ from: 20, to: 22 })
  expect(closest(file, 'import { readFile } from "fs"')).toBeUndefined()
})

const tool = (name: string, properties = {}, required: string[] = []): Tool => ({ name, description: `Does ${name}.`, parameters: { type: 'object', properties, required }, run: async () => ({ text: name }) })
it('describes few tools at first, and the others on request', async () => {
  const all = [tool('read_file'), tool('shell'), tool('update_goal'), tool('present_plan'), tool('browser_open', { url: { type: 'string', description: 'Address' } }, ['url']), tool('browser_key'), tool('own_time')]
  const names = (goal: boolean, planning = false) => lightTools(all, { goal, planning }).map((t) => t.name)
  expect(names(false)).toEqual(['read_file', 'shell', 'browser_open', 'more_tools', 'use_tool'])
  expect(names(true, true)).toEqual(['read_file', 'shell', 'update_goal', 'present_plan', 'browser_open', 'more_tools', 'use_tool'])
  const more = lightTools(all, { goal: false, planning: false }).find((t) => t.name === 'more_tools')!
  expect(more.description).toMatch(/browser \(open web pages.*other \(own_time\)/)
  expect((await more.run({ group: 'browser' }, undefined!)).text).toContain('browser_key: Does browser_key.')
  await expect(more.run({ group: 'nothing' }, undefined!)).rejects.toThrow('Use one of: browser, other')
  expect(about(all[4]!)).toBe('browser_open: Does browser_open.\n  url*: string, Address'); expect(about(all[1]!)).toBe('shell: Does shell.')
})
it('shows the inner call to the app and the outer one to the model', () => {
  const known = (n: string) => n === 'browser_open', call = (args: Record<string, unknown>) => unwrap({ id: '1', name: 'use_tool', args }, known)
  const open = { id: '1', name: 'browser_open', via: true, args: { url: 'x' } }
  expect(call({ name: 'browser_open', arguments: { url: 'x' } })).toEqual(open)
  expect(call({ name: 'browser_open', arguments: '{"url":"x"}' })).toEqual(open)
  expect(call({ name: 'browser_open', url: 'x' })).toEqual(open)
  expect(call({ name: 'rm' }).name).toBe('use_tool')
  const t = { compactedUpTo: 0, messages: [{ id: 'a', role: 'assistant', text: '', createdAt: 0, toolCalls: [open] }, { id: 'b', role: 'tool', toolCallId: '1', toolName: 'browser_open', text: 'ok', createdAt: 0 }] } as unknown as Thread
  const [a, b] = modelMessages(t)
  expect(a!.toolCalls).toEqual([{ id: '1', name: 'use_tool', args: { name: 'browser_open', arguments: { url: 'x' } } }]); expect(b!.toolName).toBe('use_tool')
})
it('tells the model which tools a message names', () => {
  const all = [tool('shell'), tool('browser_open'), tool('android_open'), tool('android_tap')]
  const said = (text: string, light = false, others: string[] = []) => namedTools(text, all, light, others)
  expect(said('Use @browser.')).toEqual([expect.stringMatching(/built-in browser.*browser_ tools/)])
  expect(said('@Android and (@search)')).toEqual([expect.stringContaining('adb does not see'), expect.stringContaining('searching the web')])
  expect(said('@computer')[0]).toContain('not available in this thread')
  for (const text of ['see @browser/index.ts', '@search.ts', 'me@phone', '`@browser`', '@browsers', '@browser-kit']) expect(said(text), text).toEqual([])
  expect(said('@browser', false, ['Browser'])).toEqual([])
  expect(said('@phone', true)[0]).toContain('android_tap: Does android_tap.'); expect(said('@phone')[0]).not.toContain('use_tool')
})
