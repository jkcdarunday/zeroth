/** The start of a text as the name of something: one line, cut between words. */
export function titleOf(text: string, most = 60): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= most) return line
  const cut = line.slice(0, most - 1), word = cut.lastIndexOf(' ')
  // A text without spaces, such as an address or Chinese, is cut where it has to be.
  return `${(word > most / 2 ? cut.slice(0, word) : cut).replace(/[\s,;:.–-]+$/, '')}…`
}
