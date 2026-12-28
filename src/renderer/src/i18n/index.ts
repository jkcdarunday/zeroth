import { api } from '../api'
import { setWords } from './words'

export const names = (code: string) => new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code

/** Loads the language of the settings, or that of the system. English comes along, others are made by the user's model. Returns its code. */
export async function loadLanguage(wanted: string): Promise<string> {
  const code = wanted || navigator.language.split('-')[0]!
  const words = code === 'en' ? undefined : await api.language(code).catch(() => undefined)
  setWords(words)
  document.documentElement.lang = words ? code : 'en'
  return words ? code : 'en'
}
