const KNOWN = String.raw`\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|xox[abp]|AKIA|AIza|glpat|npm|hf)[-_A-Za-z0-9]{12,}\b|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*|-----BEGIN [A-Z ]+-----`
const NAMED = String.raw`(?:password|passwort|passwd|secret|token|api[ _-]?key)["']?\s*(?:is|=|:)\s*\S+`
const SECRET = new RegExp(String.raw`${KNOWN}|\b[A-Za-z0-9+/_-]{40,}={0,2}\b|${NAMED}`, 'gi')
/** Takes out whatever could be a key or password. Rather too much than too little. */
export const redact = (text: string) => text.replace(SECRET, '[removed]')

const KEY = new RegExp(String.raw`${KNOWN}|\b(?=[\w+-]*\d)(?=[\w+-]*[A-Z])(?=[\w+-]*[a-z])[\w+-]{32,}={0,2}`, 'g')
const VALUE = /((?:password|passwort|passwd|secret|token|api[ _-]?key)["']?\s*[=:]\s*["']?)([^\s"',;•]{4,})/gi
// Not the addresses of git, nor icon@2x.png.
const MAIL = /\b(?!git@)[\w.+-]+@(?!\dx\.)(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi
// Addresses that every computer has are no secret: 127.0.0.1, 0.0.0.0, 255.255.255.0.
const IP4 = /(?<![\w.])(?!127\.|0\.0\.0\.0|255\.)(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\w.]*\w)/g
const IP6 = /(?<![\w:])(?=[a-f:]*\d)(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?=.{6})(?:[0-9a-f]{1,4}:){1,6}(?::[0-9a-f]{1,4}){1,6})(?![\w:])/gi
// With a country code, or grouped as in North America. Longer runs of digits are mostly something else.
const PHONE = /(?<![\w+])\+\d{1,3}[ ./-]?(?:\(?\d{1,4}\)?[ ./-]?){2,5}\d{2,4}\b|(?<![\w-])(?:\(\d{3}\) ?|\d{3}[-.])\d{3}[-.]\d{4}(?![\w-])/g
/** Covers keys, passwords and addresses of people and computers for the eyes of others, and leaves names, paths and commit ids readable. */
export const cover = (text: string) => text.replace(KEY, '••••••••').replace(VALUE, (_all, name: string) => `${name}••••••••`)
  .replace(MAIL, '•••@•••').replace(IP6, '•:•:•').replace(IP4, '•.•.•.•').replace(PHONE, '••• ••••')
