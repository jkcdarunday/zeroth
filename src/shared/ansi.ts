export interface AnsiPart { text: string; colour?: string; bold?: boolean; dim?: boolean; href?: string }

const BASE = ['#7a7a7a', '#e5686a', '#6cbf7b', '#d9a94e', '#6c9ef8', '#c58af0', '#55bcc9', 'inherit']
const cube = (n: number) => (n < 16 ? BASE[n % 8]! : n > 231 ? `rgb(${[0, 0, 0].fill(8 + (n - 232) * 10).join(',')})` : `rgb(${[Math.floor((n - 16) / 36), Math.floor((n - 16) / 6) % 6, (n - 16) % 6].map((x) => (x ? 55 + x * 40 : 0)).join(',')})`)

/** Splits text of a terminal program into coloured parts. Links lead to web pages only, and everything else is dropped. */
export function ansiParts(raw: string): AnsiPart[] {
  const parts: AnsiPart[] = []
  let now: Omit<AnsiPart, 'text'> = {}, from = 0
  const push = (text: string) => { const clean = text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ''); if (clean) parts.push({ ...now, text: clean }) }
  // eslint-disable-next-line no-control-regex
  for (const m of raw.matchAll(/\u001b\[([\d;:]*)([A-Za-z])|\u001b\]8;[^;]*;([^\u0007\u001b]*)(?:\u0007|\u001b\\)|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g)) {
    push(raw.slice(from, m.index)); from = m.index + m[0].length
    if (m[3] !== undefined) now = { ...now, href: /^https?:\/\//.test(m[3]) ? m[3] : undefined }
    if (m[2] !== 'm') continue
    const codes = (m[1] || '0').split(/[;:]/).map(Number)
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i]!
      if (c === 0) now = { href: now.href }
      else if (c === 1) now = { ...now, bold: true }
      else if (c === 2) now = { ...now, dim: true }
      else if (c === 22) now = { ...now, bold: undefined, dim: undefined }
      else if (c === 39) now = { ...now, colour: undefined }
      else if ((c >= 30 && c <= 37) || (c >= 90 && c <= 97)) now = { ...now, colour: BASE[c % 10] }
      else if (c === 38 || c === 48) {
        const wide = codes[i + 1] === 2, colour = wide ? `rgb(${codes.slice(i + 2, i + 5).map((x) => Math.min(255, x || 0)).join(',')})` : cube(Math.min(255, codes[i + 2] ?? 7))
        if (c === 38) now = { ...now, colour }
        i += wide ? 4 : 2
      }
    }
  }
  push(raw.slice(from))
  return parts
}
