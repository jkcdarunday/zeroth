import type { Settings as SettingsType } from '../../shared/types'
import { clash } from './shortcuts'

/** What cannot work, in words. Such changes are shown but not saved. */
export function check(s: SettingsType): string | undefined {
  const twice = clash(s.shortcuts)
  if (twice) return `Two actions share the shortcut ${twice.keys}: ${twice.names.join(' and ')}.`
  const host = [...s.commandHosts, ...s.siteRules.sites.map((r) => r.host)].find((h) => !/^(\*\.)?[\w-]+(\.[\w-]+)*$/.test(h))
  if (host) return `"${host}" is not a host name. Write example.com or *.example.com, without https:// or a path.`
  if (!/^https?:\/\/.*%s/.test(s.browser.search)) return 'The address of the search engine needs %s where the words go.'
  const odd = s.sshHosts.find((h) => !/^(?:wsl:)?[A-Za-z0-9_][A-Za-z0-9_.@-]*$/.test(h))
  if (odd) return `"${odd}" cannot be used as an SSH name. Give it a name in ~/.ssh/config.`
  for (const [what, url] of [['speech server', s.speechServer.url], ['server that speaks', s.voiceServer.url], ['picture server', s.imageServer.url], ['web search', s.searchUrl === 'exa' ? '' : s.searchUrl]] as const) if (url && !/^https?:\/\/\S+$/.test(url)) return `The address of the ${what} has to start with http:// or https://.`
}
