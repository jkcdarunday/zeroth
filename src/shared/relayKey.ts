const LETTERS = 'ybndrfg8ejkmcpqxot1uwisza345h769'

/** The key of a relay in hexadecimal. `0th relay` prints it like that, `pear blind-relay` in the shorter z-base-32. */
export function relayKey(text = ''): string | undefined {
  const key = text.trim().toLowerCase()
  if (/^[0-9a-f]{64}$/.test(key)) return key
  if (!/^[ybndrfg8ejkmcpqxot1uwisza345h769]{52}$/.test(key)) return undefined
  // 52 letters of 5 bits are four more than the key has.
  return [...key].reduce((n, c) => n * 32n + BigInt(LETTERS.indexOf(c)), 0n).toString(2).padStart(260, '0').slice(0, 256).replace(/.{4}/g, (b) => parseInt(b, 2).toString(16))
}
