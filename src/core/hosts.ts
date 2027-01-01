import type { Settings, SiteAction, SiteRule } from '../shared/types'

/** `example.com` is that host only; `*.example.com` is it and everything below it. */
export function hostMatches(patterns: string[], host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  return patterns.some((raw) => {
    const p = raw.trim().toLowerCase()
    return !!p && (p.startsWith('*.') ? h === p.slice(2) || h.endsWith(p.slice(1)) : h === p)
  })
}

/** The user is logged in to things in their own Chrome, so what is approved there is kept apart. */
export const siteKey = (origin: string, ownChrome: boolean) => (ownChrome ? `own Chrome ${origin}` : origin)

/** `example.com`, `*.example.com`, or with a scheme and port, such as `http://example.com:8080`, which means exactly that. */
export function siteMatches(pattern: string, url: string): boolean {
  const { protocol, hostname, port } = new URL(url), m = /^(https?):\/\/([^/:]+|\[[^\]]+\])(?::(\d+))?/i.exec(pattern)
  if (!m) return hostMatches([pattern.replace(/:\d+$/, '')], hostname) && (!/:\d+$/.test(pattern) || pattern.endsWith(`:${port}`))
  return protocol === `${m[1]!.toLowerCase()}:` && hostMatches([m[2]!], hostname) && port === (m[3] === (m[1]!.toLowerCase() === 'https' ? '443' : '80') ? '' : m[3] ?? '')
}
/** How a site is written into the rules: the host is enough for ordinary ones. */
export const siteName = (url: string) => { const { protocol, origin, hostname, port } = new URL(url); return protocol === 'https:' && !port ? hostname : origin }

/** The strictest rule that names the site, otherwise the general one. */
export function siteRule(rules: Settings['siteRules'], url: string, what: SiteAction): SiteRule {
  const own = rules.sites.filter((r) => r[what] && siteMatches(r.host, url)).map((r) => r[what]!)
  return own.includes('block') ? 'block' : own.includes('ask') ? 'ask' : own.includes('allow') ? 'allow' : rules.defaults[what] ?? 'ask'
}
