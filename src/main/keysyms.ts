/** Keys by the names that X11 gives them, which Wayland desktops use too. */
const NAMED: Record<string, number> = {
  return: 0xff0d, enter: 0xff0d, tab: 0xff09, escape: 0xff1b, backspace: 0xff08, delete: 0xffff, insert: 0xff63, home: 0xff50, end: 0xff57, left: 0xff51, up: 0xff52, right: 0xff53, down: 0xff54,
  prior: 0xff55, page_up: 0xff55, next: 0xff56, page_down: 0xff56, menu: 0xff67, ctrl: 0xffe3, control: 0xffe3, shift: 0xffe1, alt: 0xffe9,
  space: 0x20, minus: 0x2d, equal: 0x3d, plus: 0x2b, comma: 0x2c, period: 0x2e, slash: 0x2f,
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, 0xffbe + i])),
}
export function keysym(name: string): number {
  const code = NAMED[name.toLowerCase()] ?? ([...name].length === 1 ? charSym(name) : undefined)
  if (code === undefined) throw new Error(`"${name}" is not a key. Write Return, Escape, Tab, ctrl+s or shift+Tab.`)
  return code
}
export function charSym(c: string): number {
  const code = c.codePointAt(0)!
  if (c === '\n' || c === '\r') return NAMED.return!
  if (c === '\t') return NAMED.tab!
  return (code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff) ? code : 0x1000000 + code
}
