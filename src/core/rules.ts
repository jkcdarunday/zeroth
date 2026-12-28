import type { CommandRule } from '../shared/types'

/** Programs that run whatever they are given, so approving them by prefix would approve anything. */
const RUNNERS = new Set(['bash', 'sh', 'zsh', 'fish', 'dash', 'env', 'sudo', 'doas', 'su', 'xargs', 'eval', 'exec', 'source', '.', 'command', 'builtin',
  'nohup', 'setsid', 'timeout', 'nice', 'time', 'watch', 'ssh', 'find', 'awk', 'sed', 'perl', 'ruby', 'python', 'python3', 'node', 'deno', 'bun', 'npx', 'bunx', 'uvx', 'docker', 'podman', 'rm', 'curl', 'wget'])

/**
 * Splits a command line into simple commands of plain words. Returns undefined for anything whose
 * effect is not visible in its words: substitution, variables, redirects, globs in the program name,
 * assignments, grouping. Such commands always need a fresh decision.
 */
export function parseCommand(line: string): string[][] | undefined {
  const commands: string[][] = [[]]
  let word: string | undefined
  const end = () => { if (word !== undefined) commands.at(-1)!.push(word); word = undefined }
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (c === "'") {
      const close = line.indexOf("'", i + 1)
      if (close < 0) return undefined
      word = (word ?? '') + line.slice(i + 1, close)
      i = close
    } else if (c === '"') {
      let j = i + 1, text = ''
      for (; line[j] !== '"'; j++) {
        if (j >= line.length || line[j] === '$' || line[j] === '`') return undefined
        // Inside double quotes a backslash only escapes these four characters.
        if (line[j] === '\\' && '"\\$`'.includes(line[j + 1] ?? ' ')) j++
        text += line[j]
      }
      word = (word ?? '') + text
      i = j
    } else if (c === ' ' || c === '\t') end()
    else if (c === '\n' || c === ';') { end(); commands.push([]) }
    else if (c === '&' || c === '|') {
      end()
      if (line[i + 1] === c) i++
      else if (c === '&') return undefined // background jobs outlive the command
      commands.push([])
    } else if ('$`<>(){}\\#!'.includes(c)) return undefined
    else word = (word ?? '') + c
  }
  end()
  const out = commands.filter((x) => x.length)
  if (!out.length || out.some((x) => /[=*?[\]~]/.test(x[0]!))) return undefined
  return out
}

/** A word of a rule can list alternatives: push|pull. */
const matches = (words: string[], rule: CommandRule) => rule.prefix.length > 0 && rule.prefix.every((p, i) => words[i] !== undefined && (words[i] === p || p.split('|').includes(words[i]!)))

export interface Ruling { is: 'allow' | 'deny' | 'ask' | 'open'; reason?: string }
/** Every part of a command must be allowed; one denied part denies it all. `open` means that no rule says anything. */
export function ruleOn(line: string, rules: CommandRule[], project: string): Ruling {
  const relevant = rules.filter((r) => !r.project || r.project === project), of = (is: CommandRule['action']) => relevant.filter((r) => r.action === is)
  const parsed = parseCommand(line)
  // One that cannot be understood errs on the side of a rule whose words appear in it.
  const hit = (r: CommandRule) => (parsed ? parsed.some((c) => matches(c, r)) : line.includes(r.prefix.map((p) => p.split('|')[0]).join(' ')))
  for (const is of ['deny', 'ask'] as const) { const r = of(is).find(hit); if (r) return { is, reason: r.reason } }
  return { is: parsed?.every((c) => of('allow').some((r) => matches(c, r))) ? 'allow' : 'open' }
}
export const decide = (line: string, rules: CommandRule[], project: string): 'allow' | 'deny' | 'ask' => { const { is } = ruleOn(line, rules, project); return is === 'open' ? 'ask' : is }

/** The rule offered as "always allow": program and subcommand, or the whole command for risky programs. */
export function suggestRule(line: string): string[] | undefined {
  const parsed = parseCommand(line)
  if (parsed?.length !== 1) return undefined
  const words = parsed[0]!
  if (RUNNERS.has(words[0]!.split('/').pop()!)) return words
  return words[1] && /^[a-z][\w:-]*$/i.test(words[1]) ? words.slice(0, 2) : words
}
