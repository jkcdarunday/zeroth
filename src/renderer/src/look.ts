import { here } from './here'
import { byTouch } from './phoneApp'
import { createContext } from 'react'
import type { Colours, FontStyle, ReasoningEffort, Settings } from '../../shared/types'

/** The settings that threads look at while they are drawn. `finding` opens everything, so that a search can reach it. */
export interface Look { /** Commands of the thread in view run in a container of its project. */ contained?: boolean; detail: 'folded' | 'open' | 'full'; thinking?: 'open' | 'none'; outputLines: number; sendWith: Settings['sendWith']; followUp: Settings['followUp']; finding: boolean; smart?: boolean; streamer?: boolean; formatted: boolean; showContext: boolean; statusLine: Settings['statusLine']; compactAt: number; /** For how much a thread may hold. */ limits: Pick<Settings, 'contextLimit' | 'modelSettings' | 'presets'>; efforts: ReasoningEffort[]; fullAccess: boolean; modesOff: Settings['modesOff']; profiles: Settings['profiles']; lockdown: boolean; spell?: boolean; voice: Settings['voice']; /** Model servers in the user's order. */ servers: { id: string; name: string; kind: string }[] }
export const LookContext = createContext<Look>({ detail: 'folded', outputLines: 0, sendWith: 'enter', followUp: 'steer', finding: false, formatted: true, showContext: true, statusLine: { on: false, items: [], command: '' }, compactAt: 80, limits: { contextLimit: 0, modelSettings: {}, presets: [] }, efforts: ['default', 'low', 'high', 'xhigh'], fullAccess: true, modesOff: [], profiles: [], lockdown: false, voice: { microphone: '', hotkey: '', live: false, lower: false, words: [], keep: true, interrupt: true, approve: false, captions: true, speed: 1 }, servers: [] })

export const lookOf = (s: Settings, finding = false): Look => ({
  detail: s.appearance.detail ?? 'folded', thinking: s.appearance.thinking, outputLines: s.outputLines, sendWith: s.sendWith, followUp: s.followUp, finding, smart: s.appearance.smart, streamer: s.appearance.streamer, spell: s.appearance.spell,
  formatted: s.formatted, showContext: s.showContext, statusLine: s.statusLine, compactAt: s.compactAt, limits: { contextLimit: s.contextLimit, modelSettings: s.modelSettings, presets: s.presets }, efforts: s.efforts, fullAccess: s.fullAccess, modesOff: s.modesOff, profiles: s.profiles, lockdown: s.lockdown, voice: s.voice, servers: s.providers.map(({ id, name, kind }) => ({ id, name, kind })),
})
/** Puts the user's look on the page, and keeps it right when light turns to dark. */
export function wearLook(a: Settings['appearance']): () => void {
  const root = document.documentElement
  const wear = () => {
    for (const [k, v] of Object.entries(lookStyles(a, colourMode()))) if (v) root.style.setProperty(k, v); else root.style.removeProperty(k)
    for (const [k, v] of Object.entries(lookMarks(a))) if (v) root.dataset[k] = v; else delete root.dataset[k]
  }
  wear()
  const watch = new MutationObserver(wear)
  watch.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
  return () => watch.disconnect()
}

export interface Theme { base?: Settings['theme']; accent?: string; background?: string; text?: string; contrast?: number }
export const PRESETS: Record<string, Theme> = {
  Zeroth: {},
  Slate: { base: 'dark', accent: '#7aa2f7', background: '#1a1b26', text: '#c8d3f5' },
  Forest: { base: 'dark', accent: '#8fbf7f', background: '#141a16', text: '#dfe7dd' },
  Ember: { base: 'dark', accent: '#e8935a', background: '#1b1614', text: '#efe4dc' },
  Ink: { base: 'dark', accent: '#c4a7e7', background: '#000000', text: '#f0f0f0', contrast: 80 },
  Paper: { base: 'light', accent: '#a4552d', background: '#fbf7ef', text: '#33302a' },
  Deep: { base: 'dark', accent: '#4fc1b0', background: '#0f1a20', text: '#d5e3e6' },
  Plum: { base: 'dark', accent: '#e08bc0', background: '#1d1520', text: '#eee2ee' },
  Coal: { base: 'dark', accent: '#e8c25a', background: '#121212', text: '#e4e4e4', contrast: 60 },
  Terminal: { base: 'dark', accent: '#57d977', background: '#050805', text: '#b9e8c0', contrast: 65 },
  Dusk: { base: 'dark', accent: '#f0a07a', background: '#1c1d2b', text: '#dcdcf0' },
  Moss: { base: 'light', accent: '#4f7f3a', background: '#f4f6ee', text: '#2a3024' },
  Rose: { base: 'light', accent: '#c0406f', background: '#fdf5f7', text: '#382a30' },
  Chalk: { base: 'light', accent: '#1a1a1a', background: '#ffffff', text: '#111111', contrast: 75 },
  Sand: { base: 'light', accent: '#8a6a1f', background: '#f7f3e8', text: '#363022' },
  Mist: { base: 'light', accent: '#2f6fb0', background: '#f3f6f9', text: '#1e2a36' },
}
const COLOUR = /^#[0-9a-f]{6}$/i
/** Reads a theme somebody shared. Only known parts with sound values are taken. */
export function readTheme(text: string): Theme {
  let raw: Record<string, unknown>
  try { raw = JSON.parse(text.trim().replace(/^zeroth-theme:/, '')) } catch { throw new Error('That is not a theme.') }
  const colour = (v: unknown) => (typeof v === 'string' && COLOUR.test(v) ? v : undefined)
  const theme: Theme = { accent: colour(raw.accent), background: colour(raw.background), text: colour(raw.text) }
  if (['dark', 'light', 'system'].includes(raw.base as string)) theme.base = raw.base as Settings['theme']
  if (typeof raw.contrast === 'number' && raw.contrast >= 0 && raw.contrast <= 100) theme.contrast = raw.contrast
  if (!Object.values(theme).some((v) => v !== undefined)) throw new Error('That is not a theme.')
  return theme
}

/** What a press of Enter does in a message box: sends, sends the other way than usual, or nothing of its own. */
export function enterSends(e: { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; nativeEvent: { isComposing: boolean } }, how: Settings['sendWith'], text: string): 'usual' | 'other' | undefined {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing) return undefined
  // The keyboard of a phone has no Shift with Enter, and a button to send is next to it.
  const mod = e.ctrlKey || e.metaKey, needed = (byTouch() && !here().enter) || how === 'mod' || (how === 'lines' && text.includes('\n'))
  if (e.altKey) return 'other'
  if (needed) return mod ? 'usual' : undefined
  return e.shiftKey ? undefined : mod ? 'other' : 'usual'
}

export const colourMode = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')
const WEIGHT = { medium: '500', bold: '700', italic: undefined } as const

/** The style properties for the user's own look; undefined ones go back to the style sheet. */
export function lookStyles(a: Settings['appearance'], mode: 'light' | 'dark'): Record<string, string | undefined> {
  const c: Colours = a.separate ? a[mode] ?? {} : a, f = { ...a, ...(a.separate && Object.fromEntries(Object.entries(a.fonts?.[mode] ?? {}).filter(([, v]) => v))) }
  const own = c.background || c.text || c.contrast !== undefined || a.high === 'on', bg = c.background ?? 'var(--bg0)', text = c.text ?? 'var(--text0)', k = Math.max(c.contrast ?? 50, a.high === 'on' ? 100 : 0) / 50
  const mix = (share: number) => (own ? `color-mix(in srgb, ${text} ${Math.round(share * 10) / 10}%, ${bg})` : undefined)
  const font = (name?: string, rest = '') => (name ? `"${name.replace(/["\\;{}]/g, '')}", ${rest}` : undefined)
  const style = (name: string, s?: FontStyle) => ({ [`--${name}-weight`]: s && WEIGHT[s], [`--${name}-slant`]: s === 'italic' ? 'italic' : undefined })
  return {
    '--accent': c.accent, '--bg': own ? bg : undefined, '--text': own ? text : undefined,
    '--frame': mix(4), '--side': mix(5), '--raised': mix(5 + 4 * k), '--line': mix(a.high === 'on' ? 38 : 6 + 7 * k), '--dim': mix(a.high === 'on' ? 88 : Math.min(90, 40 + 18 * k)),
    '--sans': font(f.font, 'system-ui, sans-serif'), '--content': font(f.contentFont, 'system-ui, sans-serif'), '--mono': font(f.codeFont, 'ui-monospace, monospace'),
    '--size': a.size ? `${a.size}px` : undefined, '--ui': a.uiSize ? `${a.uiSize}px` : undefined, '--code-size': a.codeSize ? `${a.codeSize}px` : undefined,
    '--column': a.width === 'wide' ? '1100px' : a.width === 'full' ? 'none' : undefined,
    ...style('sans', a.fontStyle), ...style('content', a.contentStyle), ...style('mono', a.codeStyle),
  }
}
/** What style sheets ask for: `<html data-motion="off">` and the like. */
export const lookMarks = (a: Settings['appearance']): Record<string, string | undefined> => ({ motion: a.motion, high: a.high, markers: a.markers, pointers: a.pointers ? 'on' : undefined })
