import { useSyncExternalStore } from 'react'
import type { Settings } from '../../shared/types'

/** What a phone, tablet or browser elsewhere has for itself. It stays there, and the computer keeps its own settings. */
export interface Here { /** In percent of the usual. */ text: number; theme: 'computer' | 'light' | 'dark'; /** For keyboards that have a Shift key. */ enter: boolean; /** Nothing means the one of the computer. */ line?: Settings['statusLine'] }
const USUAL: Here = { text: 100, theme: 'computer', enter: false }
const read = (): Here => { try { return { ...USUAL, ...(JSON.parse(localStorage.getItem('here') ?? '{}') as Partial<Here>) } } catch { return USUAL } }
/** Tests have no window. */
const afar = typeof window !== 'undefined' && !window.zeroth
let now = afar ? read() : USUAL
const heard = new Set<() => void>()
const wear = () => document.documentElement.style.setProperty('--text-scale', String(now.text / 100))
if (afar) wear()
export const here = () => now
export function setHere(p: Partial<Here>) { now = { ...now, ...p }; localStorage.setItem('here', JSON.stringify(now)); wear(); for (const fn of heard) fn() }
export const useHere = () => useSyncExternalStore((fn) => { heard.add(fn); return () => heard.delete(fn) }, here)
