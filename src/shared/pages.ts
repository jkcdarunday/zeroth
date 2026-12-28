/** Something that the user writes, alone or with an agent. The text itself is Markdown in a file of its own. */
export interface PageMeta { id: string; title: string; kind: 'page' | 'slides'; made: number; changed: number; /** An agent wrote last. */ agent?: boolean; favourite?: boolean; template?: boolean; colour?: string; words: number }
export interface PageAsk { kind: 'page' | 'slides'; title: string; wish: string; /** What is to be replaced; without it, something new is written. */ part?: string; around?: string }
export type PageChange = Partial<Pick<PageMeta, 'title' | 'favourite' | 'template' | 'colour'>>

/** Slides are divided by lines of dashes, and what the speaker says comes after "Notes:". */
export const cutSlides = (text: string) => {
  const out: string[] = ['']; let fence = false
  for (const l of text.split('\n')) { if (/^\s*(```|~~~)/.test(l)) fence = !fence; if (!fence && /^-{3,}\s*$/.test(l)) out.push(''); else out[out.length - 1] += `${l}\n` }
  return out.map((s) => { const at = /^notes?:[ \t]*/im.exec(s); return { text: (at ? s.slice(0, at.index) : s).trim(), notes: at ? s.slice(at.index + at[0].length).trim() : '' } }).filter((s, i, all) => s.text || s.notes || all.length === 1)
}
export const joinSlides = (s: { text: string; notes: string }[]) => s.map((x) => x.text.trim() + (x.notes.trim() ? `\n\nNotes: ${x.notes.trim()}` : '')).join('\n\n---\n\n') + '\n'

export const TEMPLATES: { title: string; kind: 'page' | 'slides'; text: string }[] = [
  { title: 'Meeting notes', kind: 'page', text: '# Meeting\n\n**When:** \n**Who:** \n\n## What we talked about\n\n- …\n\n## Decided\n\n- …\n\n## To do\n\n- [ ] …\n' },
  { title: 'Project plan', kind: 'page', text: '# Plan\n\n## Why\n\n\n## What it is, and what it is not\n\n| In | Out |\n| --- | --- |\n|  |  |\n\n## Steps\n\n- [ ] …\n\n## Risks\n\n- …\n\n## Open questions\n\n- …\n' },
  { title: 'Decision', kind: 'page', text: '# Decision\n\n## What is to be decided\n\n\n## Choices\n\n| Choice | For | Against |\n| --- | --- | --- |\n|  |  |  |\n\n## Decision and reason\n\n' },
  { title: 'Weekly report', kind: 'page', text: '# Week of \n\n## Done\n\n- …\n\n## Next\n\n- …\n\n## Stuck\n\n- …\n' },
  { title: 'Bug report', kind: 'page', text: '# What goes wrong\n\n## Steps\n\n1. …\n\n## Expected\n\n\n## What happens instead\n\n\n## Where\n\n- Version: \n- System: \n' },
  { title: 'Pitch', kind: 'slides', text: '# Name\n\nOne line that says what it is\n\n---\n\n## The problem\n\n- Who has it\n- What it costs them\n\n---\n\n## The idea\n\n- …\n\n---\n\n## How it works\n\n1. …\n\n---\n\n## What we ask for\n\n- …\n' },
  { title: 'Project update', kind: 'slides', text: '# Project update\n\nDate\n\n---\n\n## Where we are\n\n- …\n\n---\n\n## What changed\n\n| Before | Now |\n| --- | --- |\n|  |  |\n\n---\n\n## Next\n\n1. …\n' },
]
