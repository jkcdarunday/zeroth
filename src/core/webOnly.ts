import { lookup } from 'node:dns/promises'
import { realpathSync } from 'node:fs'
import { BlockList, isIP } from 'node:net'
import path from 'node:path'

// A chat for finding things out on the web. What a page talks the model into can then reach nothing of the user:
// no commands, no files but its own, no accounts, and nothing on this computer or the network at home.

/** All that such a chat has. What is not named here is left out, so a new tool has to be added on purpose. */
const TOOLS = new Set([
  'web_search', 'web_read',
  'browser_open', 'browser_elements', 'browser_read', 'browser_screenshot', 'browser_click', 'browser_type', 'browser_select', 'browser_key', 'browser_scroll', 'browser_back', 'browser_tab', 'browser_dialog', 'browser_view',
  'read_file', 'write_file', 'edit_file', 'list_dir', 'search',
  'ask_user', 'update_plan', 'update_goal', 'present_plan', 'wait', 'subagent', 'subagents', 'board', 'show_confetti',
])
export const forWebOnly = (tool: string) => TOOLS.has(tool)

/** Its files are those in its folder. Asking the user for others is not offered either. */
export function ownFile(workspace: string, abs: string): boolean {
  let root = workspace
  try { root = realpathSync(workspace) } catch {}
  return [root, workspace].some((r) => abs === r || abs.startsWith(r + path.sep))
}

const PRIVATE = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]] as const) PRIVATE.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) PRIVATE.addSubnet(net, bits, 'ipv6')
const isPrivateIp = (ip: string) => {
  const dotted = /^::ffff:([\d.]+)$/i.exec(ip)
  if (dotted) return PRIVATE.check(dotted[1]!, 'ipv4')
  // An IPv4 address in the clothes of IPv6, as URL writes it: ::ffff:7f00:1, or 64:ff9b::7f00:1 behind NAT64.
  const m = /^(?:::ffff:|64:ff9b::)([\da-f]{1,4}):([\da-f]{1,4})$/i.exec(ip), n = m && parseInt(m[1]!, 16) * 65536 + parseInt(m[2]!, 16)
  if (n !== null) return PRIVATE.check([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'), 'ipv4')
  return PRIVATE.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
}

type Resolve = (host: string) => Promise<string[]>
let proxied = false
/** Names are then looked up by the proxy, and asking for them here would tell others what is read. */
export const throughProxy = (on: boolean) => { proxied = on }
const system: Resolve = async (host) => (await lookup(host, { all: true })).map((a) => a.address)

/** Whether an address leads to this computer or the network around it, also under a public name. */
export async function leadsHome(url: string, resolve: Resolve = system): Promise<boolean> {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (isIP(host)) return isPrivateIp(host)
  if (!host.includes('.') || /\.(localhost|local|internal|lan|home|intranet|corp|home\.arpa)$/.test(host)) return true
  if (proxied) return false
  // A name that is not found leads nowhere.
  return (await resolve(host).catch(() => [])).some((a) => isIP(a) > 0 && isPrivateIp(a))
}
export async function refuseHome(url: string) {
  if (await leadsHome(url)) throw new Error(`This chat only uses the web. ${new URL(url).hostname} is on this computer or its network, which it cannot reach.`)
}
