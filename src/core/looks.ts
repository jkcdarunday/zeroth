import path from 'node:path'
import { parseCommand } from './rules'

/** One option without a value, or several short ones together. */
const option = /^--?[a-zA-Z][a-zA-Z-]*$/
const all = (re: RegExp) => (args: string[]) => args.every((a) => re.test(a))
const none = (args: string[]) => !args.length
/** With options that fit, and at most so many other words. None of them may be a pattern that the shell turns into files. */
const filter = (re: RegExp, words = 0) => (args: string[]) => args.every((a) => re.test(a) || (!a.startsWith('-') && /^[\w .,:@/%+-]+$/.test(a))) && args.filter((a) => !re.test(a)).length <= words

/**
 * Programs that only show something, with the arguments for which that is true. Git is missing on purpose: outside the
 * sandbox a repository can make it start programs, and inside nobody is asked. So is what prints files.
 */
const LOOKS: Record<string, (args: string[]) => boolean> = {
  pwd: none, whoami: none, groups: none, uptime: all(option), nproc: all(option), arch: none, id: all(/^-[a-zA-Z]+$/), echo: () => true, sleep: all(/^\d{1,3}$/),
  uname: all(/^-[a-z]+$/), date: all(/^(-u|-R|-I|\+.*)$/), hostname: all(/^-[Iifs]$/),
  // Names and sizes, not contents.
  ls: () => true, df: () => true, du: all(/^(-[a-zA-Z\d]+|--[a-z-]+=\d+|[^-].*)$/), which: all(/^(-a|[\w.+-]+)$/),
  free: all(/^-[a-z]+$/), lscpu: none, lsblk: all(/^-[a-z]$/), lsusb: none, lspci: all(/^-[a-z]+$/), 'nvidia-smi': all(/^(-L|--query-gpu=[\w.,]+|--format=[\w,]+)$/),
  // `e` without a dash, and -E on a Mac, would show the environment of programs, passwords included.
  ps: (args) => args.every((a) => /^(-[a-zA-DF-Z]+|[auxwfj]+|[\d,]+|--sort=[-+\w%,]+|[a-z%]+(,[a-z%]+)+)$/.test(a)) && !args.some((a) => /env/.test(a)),
  pgrep: filter(/^-[aflnoxu]+$/, 1),
  // ss can also end connections (-K) and write files (-D).
  ss: all(/^-[tulnpaxwei46H]+$/), netstat: all(/^-[tulnparei46]+$/), lsof: all(/^(-[nPt]+|-i[\w:.]*|-sTCP:LISTEN)$/),
  docker: (args) => /^(ps|images)$/.test(args[0] ?? '') && args.slice(1).every((a) => /^(-aq?|-q|--all)$/.test(a)),
  systemctl: (args) => { const [what, ...names] = args.filter((a) => a !== '--user' && a !== '--no-pager'); return /^(status|is-active|is-enabled)$/.test(what ?? '') && names.length > 0 && names.every((n) => /^[\w@.][\w@.-]*$/.test(n)) },
  // What these get comes from the command before them.
  grep: filter(/^-([ivcnwEFo]+|[ABCm]\d+)$/, 1), head: filter(/^-(n?\d*|c\d+)$/, 1), tail: filter(/^-(n?\d*|c\d+)$/, 1), wc: all(/^-[lwcm]+$/), sort: all(/^-[nrhu]*(k[\d,nr]+)?$/), uniq: all(/^-[cdui]+$/), cut: all(/^-[dfc].+$/),
}
LOOKS.podman = LOOKS.docker!

/** Whether every part of a command only looks at something, so that nobody has to judge it. */
export function onlyLooks(line: string, workspace: string): boolean {
  if (process.platform === 'win32') return false
  // A program of the project could call itself `ls`.
  if ((process.env.PATH ?? '').split(path.delimiter).some((d) => !path.isAbsolute(d) || d === workspace || d.startsWith(workspace + path.sep))) return false
  return !!parseCommand(line)?.every(([name, ...args]) => {
    if (!Object.hasOwn(LOOKS, name!)) return false
    // A number belongs to the option before it; any other word would be a file.
    if (name === 'head' || name === 'tail') return LOOKS[name]!(args) && args.every((a, i) => a.startsWith('-') || (/^\d+$/.test(a) && args[i - 1] === '-n'))
    return LOOKS[name!]!(args)
  })
}
