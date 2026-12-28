const KNOWN = String.raw`\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|xox[abp]|AKIA|AIza|glpat|npm|hf)[-_A-Za-z0-9]{12,}\b|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*|-----BEGIN [A-Z ]+-----`
const NAMED = String.raw`(?:password|passwort|passwd|secret|token|api[ _-]?key)["']?\s*(?:is|=|:)\s*\S+`
const SECRET = new RegExp(String.raw`${KNOWN}|\b[A-Za-z0-9+/_-]{40,}={0,2}\b|${NAMED}`, 'gi')
/** Takes out whatever could be a key or password. Rather too much than too little. */
export const redact = (text: string) => text.replace(SECRET, '[removed]')

const KEY = new RegExp(String.raw`${KNOWN}|\b(?=[\w+-]*\d)(?=[\w+-]*[A-Z])(?=[\w+-]*[a-z])[\w+-]{32,}={0,2}`, 'g')
const VALUE = /((?:password|passwort|passwd|secret|token|api[ _-]?key)["']?\s*[=:]\s*["']?)([^\s"',;•]{4,})/gi
/** Covers keys and passwords for the eyes of others, and leaves names, paths and commit ids readable. */
export const cover = (text: string) => text.replace(KEY, '••••••••').replace(VALUE, (_all, name: string) => `${name}••••••••`)
