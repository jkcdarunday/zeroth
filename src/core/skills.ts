import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { RecipeField, SkillInfo } from '../shared/types'
import { BUILTIN_SKILLS } from './builtinSkills'
import { parseFrontmatter } from './frontmatter'
import { repoRoot } from './git'
import { copyTree, obtain, parseSource } from './sources'
import { resolveReal } from './tools/paths'
import { parseYaml } from './yaml'

export interface Skill extends SkillInfo { dir?: string; body?: string; /** Set for a workflow, which is a single file. */ file?: string; /** Set for a workflow that is a program. */ script?: string }

/** The folder and its parents up to the repository root, outermost first. */
export async function projectDirs(workspace: string): Promise<string[]> {
  const root = (await repoRoot(workspace)) ?? workspace
  const dirs: string[] = []
  for (let d = workspace; ; d = path.dirname(d)) {
    dirs.unshift(d)
    if (d === root || path.dirname(d) === d) break
  }
  return dirs[0] === root ? dirs : [workspace]
}

/** Follows the Agent Skills layout: <name>/SKILL.md. Nearer folders replace farther ones by name. */
export async function loadSkills(workspace: string, globalDirs: string[], trusted = true): Promise<Skill[]> {
  const found = new Map<string, Skill>(BUILTIN_SKILLS.map((s) => [s.name, { ...s, source: 'builtin' }]))
  const sources = [
    ...globalDirs.map((dir) => ({ dir, source: 'personal' as const })),
    ...(trusted ? await projectDirs(workspace) : []).map((d) => ({ dir: path.join(d, '.agents', 'skills'), source: 'project' as const })),
  ]
  for (const { dir, source } of sources) {
    const all: string[] = await readdir(dir).catch(() => [])
    // A plugin may name the folder of a single skill.
    for (const [entry, at] of all.includes('SKILL.md') ? [[path.basename(dir), dir] as const] : all.sort().map((n) => [n, path.join(dir, n)] as const)) {
      const text = await readFile(path.join(at, 'SKILL.md'), 'utf8').catch(() => undefined)
      if (text === undefined || !/^[\w][\w.-]*$/.test(entry)) continue
      const { data } = parseFrontmatter(text)
      const name = /^[\w][\w.-]*$/.test(data.name ?? '') ? data.name! : entry
      found.set(name, { name, description: data.description ?? '', source, dir: at, ...(data.paths && { paths: data.paths.slice(0, 300) }), ...(data['disable-model-invocation'] === 'true' && { workflow: true }), ...(await extras(at)) })
    }
  }
  // Workflows are prompts for the user's own use, in the folder next to the skills.
  for (const { dir, source, sub } of sources.flatMap((x) => ['workflows', 'commands'].map((sub) => ({ ...x, sub })))) {
    const place = path.join(path.dirname(dir), sub)
    for (const entry of (await readdir(place).catch(() => [])).sort()) {
      const name = entry.replace(/\.(?:md|m?js)$/, '')
      if (name === entry || !/^[\w][\w.-]*$/.test(name)) continue
      const body = await readFile(path.join(place, entry), 'utf8').catch(() => '')
      if (entry.endsWith('js')) {
        const description = /\bdescription:\s*(?:'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`)/.exec(body)
        found.set(name, { name, description: description?.slice(1).find(Boolean) ?? 'Workflow script', source, workflow: true, script: path.join(place, entry), body: `Run the workflow script "${name}" with run_workflow and pass this as "input": $ARGUMENTS\nThen tell the user what came out.` })
        continue
      }
      found.set(name, { name, description: parseFrontmatter(body).data.description ?? '', source, workflow: true, ...fieldsOf(body), file: path.join(place, entry) })
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** What a recipe asks for. `fields:` in its head can say more about the words like $TOPIC in the text. */
function fieldsOf(source: string): { fields?: RecipeField[] } {
  const { body } = parseFrontmatter(source), head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(source)?.[1]
  const told = ((head && (parseYaml(head) as { fields?: unknown } | undefined)?.fields) || {}) as Record<string, { label?: unknown; default?: unknown; options?: unknown } | undefined>
  const text = (v: unknown) => (v === undefined || v === null ? undefined : String(v).slice(0, 2000))
  const keys = [...new Set([...body.matchAll(/\$([A-Z_][A-Z0-9_]*)\b/g)].map((m) => m[1]!))].filter((k) => k !== 'ARGUMENTS').slice(0, 20)
  return keys.length ? { fields: keys.map((key) => { const t = told[key]; return { key, label: text(t?.label), default: text(t?.default), ...(Array.isArray(t?.options) && { options: t.options.map(String).slice(0, 50) }) } }) } : {}
}
/** Writes a recipe of the user, or one that somebody passed on. */
export async function saveRecipe(dir: string, name: string, text: string): Promise<void> {
  if (!NAME.test(name)) throw new Error('A name has only letters, digits, dots and -.')
  if (!parseFrontmatter(text).body.trim()) throw new Error('The recipe has no text.')
  await mkdir(dir, { recursive: true }); await writeFile(path.join(dir, `${name}.md`), text)
}

const say = (v: unknown, max = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
/** The data file next to a skill, as Codex reads it: a name to show, what it needs, and whether the model may choose it. */
async function extras(dir: string): Promise<Partial<Skill>> {
  const text = await readFile(path.join(dir, 'agents', 'openai.yaml'), 'utf8').catch(() => undefined)
  if (text === undefined) return {}
  const all = parseYaml(text) as { interface?: Record<string, unknown>; policy?: Record<string, unknown>; dependencies?: { tools?: any[] } } | undefined
  const needs = (Array.isArray(all?.dependencies?.tools) ? all.dependencies.tools : []).flatMap((t) => { const name = t?.type === 'mcp' && say(t.value, 80); return name && /^[\w-]+$/.test(name) ? [{ name, url: say(t.url), command: say(t.command), note: say(t.description) }] : [] })
  return { title: say(all?.interface?.display_name, 100), prompt: say(all?.interface?.default_prompt, 500), ...(needs.length && { needs }), ...(all?.policy?.allow_implicit_invocation === false && { workflow: true }) }
}

const NAME = /^[\w][\w.-]*$/
/** Copies every skill of a source into the user's folder. */
export async function installSkills(dir: string, source: string): Promise<string[]> {
  await mkdir(dir, { recursive: true })
  const temp = await mkdtemp(path.join(dir, '.new-'))
  try {
    const from = await obtain(parseSource(source), temp), names: string[] = []
    for (const f of (await readdir(from, { recursive: true })).filter((f) => /(^|[\\/])SKILL\.md$/.test(f)).slice(0, 200)) {
      const at = path.join(from, path.dirname(f)), name = path.dirname(f) === '.' ? parseFrontmatter(await readFile(path.join(from, f), 'utf8')).data.name ?? path.basename(source) : path.basename(at)
      if (!NAME.test(name) || names.includes(name)) continue
      await rm(path.join(dir, name), { recursive: true, force: true })
      await copyTree(at, path.join(dir, name))
      names.push(name)
    }
    if (!names.length) throw new Error('There is no SKILL.md in it.')
    return names
  } finally { await rm(temp, { recursive: true, force: true }) }
}
/** Writes a new skill. Its name is taken from the text. */
export async function newSkill(dir: string, text: string): Promise<string> {
  const { data } = parseFrontmatter(text), name = data.name ?? ''
  if (!NAME.test(name)) throw new Error('The text must begin with a part between --- lines that has a "name:" of letters, digits and -, and a "description:".')
  if (await readFile(path.join(dir, name, 'SKILL.md')).then(() => true, () => false)) throw new Error('You have a skill with this name already.')
  await mkdir(path.join(dir, name), { recursive: true })
  await writeFile(path.join(dir, name, 'SKILL.md'), text)
  return name
}

/** Puts what the user wrote after the name into the text: $ARGUMENTS, $1 to $9, and $KEY for KEY=value. */
export function fillArguments(body: string, args: string): string {
  const words = [...args.matchAll(/(\w+=)?(?:"([^"]*)"|'([^']*)'|(\S+))/g)].map((m) => (m[1] ?? '') + (m[2] ?? m[3] ?? m[4] ?? ''))
  const named = new Map(words.flatMap((w) => { const m = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(w); return m ? [[m[1]!, m[2]!] as const] : [] })), plain = words.filter((w) => !/^[A-Za-z_]\w*=/.test(w))
  return body.replace(/\$(?:ARGUMENTS\b|([1-9])(?!\d)|([A-Z_][A-Z0-9_]*)\b)/g, (all, n?: string, key?: string) => (n ? plain[Number(n) - 1] ?? '' : key ? named.get(key) ?? all : args))
}
/** Skills named anywhere in a message as $name, or as /name, and what was written after each. Case and _ for - do not matter. */
export function skillsIn<T extends { name: string }>(text: string, skills: T[]): { skill: T; args: string }[] {
  const plain = (s: string) => s.toLowerCase().replaceAll('_', '-'), by = new Map(skills.map((s) => [plain(s.name), s]))
  const outside = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, (m) => ' '.repeat(m.length)), found = [...outside.matchAll(/(?:^|(?<=[\s(]))[$/]([\w][\w.-]*)/g)].flatMap((m) => { const name = plain(m[1]!.replace(/[.-]+$/, '')), skill = by.get(name); return skill ? [{ skill, from: m.index, to: m.index + 1 + name.length }] : [] })
  return found.slice(0, 6).map((f, i) => ({ skill: f.skill, args: text.slice(f.to, found[i + 1]?.from).trim() })).filter((f, i, all) => all.findIndex((x) => x.skill === f.skill) === i)
}

/** The skill's instructions, or one of the files that come with it. */
export async function readSkill(skill: Skill, file?: string): Promise<string> {
  if (skill.file) return parseFrontmatter(await readFile(skill.file, 'utf8')).body.trim()
  if (!skill.dir) return skill.body ?? ''
  if (file) {
    const root = await resolveReal(skill.dir, '.')
    const abs = await resolveReal(root, file)
    if (!abs.startsWith(root + path.sep)) throw new Error('That file is not part of the skill.')
    return readFile(abs, 'utf8')
  }
  const { body } = parseFrontmatter(await readFile(path.join(skill.dir, 'SKILL.md'), 'utf8'))
  const files = (await readdir(skill.dir, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile() && e.name !== 'SKILL.md')
    .map((e) => path.relative(skill.dir!, path.join(e.parentPath, e.name))).slice(0, 60)
  return `${body.trim()}\n\n[Skill folder: ${skill.dir}${files.length ? `\nFiles, readable with use_skill and "file": ${files.join(', ')}` : ''}]`
}
