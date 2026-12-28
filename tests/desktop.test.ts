import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ desktopCapturer: {}, nativeImage: {}, screen: {} }))
const { offLimits } = await import('../src/main/computer')
const { Variant, decode, encode } = await import('../src/main/dbus')
const { swayWindows, typingParts } = await import('../src/main/desktopSway')
const { charSym, keysym } = await import('../src/main/keysyms')

it('writes and reads D-Bus values', () => {
  const sig = 'yoa{sv}(id)asbx', values = [7, '/a/b', { text: new Variant('s', 'ü€'), many: new Variant('au', [1, 2]), none: new Variant('a{sv}', {}) }, [-5, 1.5], ['x', ''], true, -9n]
  const bytes = encode(sig, values)
  expect(decode(sig, bytes)).toEqual({ values: [7, '/a/b', { text: 'ü€', many: [1, 2], none: {} }, [-5, 1.5], ['x', ''], true, -9n], end: bytes.length })
  // An empty list of 8-byte items still has the gap before its first item.
  expect(encode('a{sv}', [{}]).length).toBe(8)
})

it('knows keys and characters', () => {
  expect([keysym('Return'), keysym('ctrl'), keysym('s'), keysym('F5'), charSym('ü'), charSym('€'), charSym('\n')]).toEqual([0xff0d, 0xffe3, 0x73, 0xffc2, 0xfc, 0x10020ac, 0xff0d])
  expect(() => keysym('nokey')).toThrow('is not a key')
})

it('never gives wtype more than 12 different characters', () => {
  const text = 'The quick brown fox jumps over the lazy dog, 0123456789 ümlaut 🙂'
  const parts = typingParts(text)
  expect(parts.join('')).toBe(text)
  for (const p of parts) expect(new Set(p).size).toBeLessThanOrEqual(12)
  expect(typingParts('')).toEqual([])
})

it('lists Sway windows with the topmost last', () => {
  const rect = { x: 0, y: 0, width: 10, height: 10 }, n = (id: number, more: object = {}) => ({ id, type: 'con', name: `w${id}`, pid: id, visible: true, focused: false, rect, nodes: [], floating_nodes: [], ...more })
  const tree = { ...n(1), pid: undefined, nodes: [n(2, { app_id: 'one', fullscreen_mode: 1 }), n(3, { visible: false }), n(4, { window_properties: { class: 'XTerm' } })], floating_nodes: [n(5, { app_id: 'zeroth' })] }
  expect(swayWindows(tree as never).map((w) => [w.id, w.app, w.own])).toEqual([['4', 'XTerm', false], ['5', 'zeroth', true], ['2', 'one', false]])
})

it('keeps away from terminals, launchers and questions of the system', () => {
  for (const app of ['org.kde.konsole', 'foot', 'org.gnome.Console', 'org.gnome.Ptyxis', 'plasmashell', 'org.kde.krunner', 'org.freedesktop.impl.portal.desktop.kde', 'xdg-desktop-portal-kde', 'org.kde.polkit-kde-authentication-agent-1', 'org.kde.kwalletd6']) expect(offLimits({ app, own: false }), app).toBeTruthy()
  for (const app of ['org.kde.kwrite', 'org.kde.dolphin', 'chromium']) expect(offLimits({ app, own: false }), app).toBeUndefined()
})
