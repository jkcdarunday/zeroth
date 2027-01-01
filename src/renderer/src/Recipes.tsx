import { useState } from 'react'
import type { RecipeField, SkillInfo } from '../../shared/types'
import { api } from './api'
import { Button } from './Button'
import { Remove } from './PluginPage'
import { Row, Sheet } from './SettingsParts'

/** What a field is called when the recipe does not say it: TARGET_LANGUAGE becomes "Target language". */
const nameOf = (f: RecipeField) => f.label ?? f.key[0] + f.key.slice(1).toLowerCase().replaceAll('_', ' ')
/** As `fillArguments` reads it again: in quotes of a kind that the text does not have. */
const quoted = (v: string) => (!v.includes('"') ? `"${v}"` : !v.includes("'") ? `'${v}'` : `"${v.replaceAll('"', '”')}"`)
export const callOf = (name: string, fields: RecipeField[], values: Record<string, string>) => `/${name} ${fields.map((f) => `${f.key}=${quoted(values[f.key] ?? f.default ?? '')}`).join(' ')}`

/** Asks for what a recipe needs before it starts. */
export function RecipeForm({ recipe, onDone, onClose }: { recipe: SkillInfo; onDone(text: string): void; onClose(): void }) {
  const fields = recipe.fields ?? [], [values, setValues] = useState<Record<string, string>>({}), of = (f: RecipeField) => values[f.key] ?? f.default ?? ''
  const put = (f: RecipeField, v: string) => setValues((x) => ({ ...x, [f.key]: v })), ready = fields.every((f) => of(f).trim())
  const start = () => { if (ready) onDone(callOf(recipe.name, fields, values)) }
  return <Sheet title={recipe.title ?? recipe.name} note={recipe.description && <span translate="no">{recipe.description}</span>} onClose={onClose} actions={<Button type="button" kind="primary" disabled={!ready} onClick={start}>Start</Button>}>
    {fields.map((f) => <Row key={f.key} below={!f.options} label={<span translate="no">{nameOf(f)}</span>}>
      {f.options ? <select aria-label={nameOf(f)} value={of(f)} onChange={(e) => put(f, e.target.value)}>{!of(f) && <option value="">Choose one</option>}{f.options.map((o) => <option key={o}>{o}</option>)}</select>
        : <textarea rows={1} className="grows" aria-label={nameOf(f)} value={of(f)} onChange={(e) => put(f, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); start() } }} />}</Row>)}
  </Sheet>
}

const HEAD = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/
const line = (v: string) => JSON.stringify(v.replace(/\s+/g, ' ').trim())
/** Writes a recipe, or changes one. The file can be passed on as it is. */
export function RecipeSheet({ recipe, source = '', onSaved, onClose }: { recipe?: SkillInfo; source?: string; onSaved(): void; onClose(): void }) {
  const [name, setName] = useState(recipe?.name ?? ''), [about, setAbout] = useState(recipe?.description ?? ''), [body, setBody] = useState(source.replace(HEAD, '').trim()), [problem, setProblem] = useState<string>()
  const [told, setTold] = useState<Record<string, RecipeField>>(Object.fromEntries((recipe?.fields ?? []).map((f) => [f.key, f])))
  const keys = [...new Set([...body.matchAll(/\$([A-Z_][A-Z0-9_]*)\b/g)].map((m) => m[1]!))].filter((k) => k !== 'ARGUMENTS'), put = (key: string, p: Partial<RecipeField>) => setTold((t) => ({ ...t, [key]: { ...t[key], key, ...p } }))
  const text = () => {
    const more = keys.flatMap((k) => { const f = told[k]; return f && (f.label || f.default || f.options?.length) ? [`  ${k}:`, ...(f.label ? [`    label: ${line(f.label)}`] : []), ...(f.default ? [`    default: ${line(f.default)}`] : []), ...(f.options?.length ? [`    options: [${f.options.map(line).join(', ')}]`] : [])] : [] })
    return `---\ndescription: ${line(about)}\n${more.length ? `fields:\n${more.join('\n')}\n` : ''}---\n${body.trim()}\n`
  }
  const save = async () => {
    const to = name.trim().replace(/\s+/g, '-')
    if (!to || !body.trim()) return setProblem(to ? 'What shall the agent do?' : 'It needs a name.')
    try { await api.saveRecipe(to, text()); if (recipe && recipe.name !== to) await api.removeRecipe(recipe.name); onSaved(); onClose() } catch (e) { setProblem((e as Error).message) }
  }
  return <Sheet wide title={recipe ? 'Recipe' : 'New recipe'} note="A task that you give more than once. Write words like $TOPIC where something differs each time, and Zeroth asks for it. Start it with / and its name." onClose={onClose} actions={<>
    {recipe && <Remove label={`Remove ${recipe.name}`} onClick={() => { if (confirm(`Delete the recipe ${recipe.name}?`)) void api.removeRecipe(recipe.name).then(() => { onSaved(); onClose() }, (e: Error) => setProblem(e.message)) }} />}{problem && <small className="bad grow">{problem}</small>}
    <Button type="button" disabled={!body.trim()} title="A file that others can add to their Zeroth" onClick={() => void api.saveAs(`${name.trim() || 'recipe'}.md`, btoa(String.fromCodePoint(...new TextEncoder().encode(text())))).catch((e: Error) => setProblem(e.message))}>Pass on</Button><Button type="button" kind="primary" onClick={() => void save()}>Save</Button></>}>
    <Row label="Name"><input aria-label="Name of the recipe" value={name} placeholder="compare-products" onChange={(e) => setName(e.target.value)} /></Row>
    <Row label="What it is for"><input aria-label="What it is for" value={about} onChange={(e) => setAbout(e.target.value)} /></Row>
    <Row below label="Task"><textarea rows={7} aria-label="Task of the recipe" value={body} placeholder="Compare three $PRODUCT under $PRICE and say which one you would take." onChange={(e) => setBody(e.target.value)} /></Row>
    {keys.map((k) => <Row key={k} label={<code translate="no">${k}</code>}><input aria-label={`Question for ${k}`} placeholder="What to ask" value={told[k]?.label ?? ''} onChange={(e) => put(k, { label: e.target.value || undefined })} /><input aria-label={`Usual answer for ${k}`} placeholder="Usual answer" value={told[k]?.default ?? ''} onChange={(e) => put(k, { default: e.target.value || undefined })} />
      <input aria-label={`Choices for ${k}`} placeholder="Choices, with commas" defaultValue={told[k]?.options?.join(', ')} onChange={(e) => { const l = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); put(k, { options: l.length ? l : undefined }) }} /></Row>)}
  </Sheet>
}
