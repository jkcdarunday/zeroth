import { fileURLToPath, pathToFileURL } from 'node:url'
import { type Sight, hint } from '../core/sight'
import type { BrowserSettings } from '../shared/types'
import { clip } from '../core/tools/types'
import { SAVE, toSave } from '../core/tools/savePicture'
import { askSite } from '../core/tools/web'
import type { BrowserData } from './browserData'
import { type Tool, type ToolContext, type ToolResult, optNum, str } from '../core/tools/types'
import { siteKey, siteName } from '../core/hosts'
import { locate } from '../core/tools/paths'
import type { AgentBrowser, Risk } from './browser'
import type { BrowserTabs } from './browserTabs'

const s = (description: string) => ({ type: 'string', description })
const n = (description: string) => ({ type: 'number', description })

const isLocal = (host: string) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(host) || host.endsWith('.localhost')

/** Every other site than this computer is approved once per thread. Files count as what they are. */
async function authorize(ctx: ToolContext, b: AgentBrowser, url = b.url, justApproved?: string) {
  if (!/^file:/i.test(url)) return askSite(ctx, url, b.external, justApproved)
  if (ctx.webOnly) throw new Error('This chat opens web pages only. Read its files with read_file.')
  if (b.external) throw new Error('Files can only be opened in the built-in browser.')
  await locate(ctx.workspace, fileURLToPath(url), ctx.folders)
  if (ctx.access(fileURLToPath(url)) === 'none') throw new Error('The user does not let agents read this file.')
}
/** Asks before something that costs money, hands over data of a person, or is sent for good. */
async function guard(ctx: ToolContext, b: AgentBrowser, risk: Risk | undefined, confirm: BrowserSettings['confirm'], typing = false) {
  if (!risk || confirm === 'never' || !/^https?:/.test(b.url)) return
  const { host, origin, hostname } = new URL(b.url), name = risk.name.slice(0, 80)
  if (isLocal(hostname)) return
  if (risk.kind === 'pay') return ctx.approve(`Press "${name}" on ${host}`, `This may cost money or bind you.\n${b.url}`, { always: true })
  if (typing && risk.kind !== 'send') return ctx.approve(`Fill in "${name}" on ${host}`, `${risk.kind === 'card' ? 'This field is for payments.' : 'This field is for proving who you are.'}\n${b.url}`, { always: true })
  // Who allowed a site themselves knows what they use it for. The model judged only that it may be used.
  if (typing || (confirm !== 'send' && !ctx.judgedSite?.(b.url))) return
  if (risk.kind === 'delete') return ctx.approve(`Press "${name}" on ${host}`, `This may delete something for good.\n${b.url}`)
  const key = `send ${siteKey(origin, b.external)}`
  if (risk.kind === 'send' && !ctx.remembered(key)) return ctx.approve(`Send a form on ${host} with "${name}"`, b.url, { origin: key })
}

/** `getTabs` returns the thread's browser, creating and revealing it. */
export function browserTools(getTabs: () => BrowserTabs, sight: () => Sight, data: BrowserData, settings: BrowserSettings): Tool[] {
  /** The active tab, once the user is not using the browser themselves. */
  const ready = async (ctx: ToolContext): Promise<AgentBrowser> => {
    const tabs = getTabs()
    await tabs.whenFree(ctx.signal)
    const b = tabs.acting
    await b.driver.show?.()
    return b
  }
  /** Wraps a page action: checks the current site first, reports the page state afterwards. */
  const action = (fn: (b: AgentBrowser, args: Record<string, unknown>, ctx: ToolContext) => Promise<string | void>) =>
    async (args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> => {
      const b = await ready(ctx)
      if (!b.url || b.url === 'about:blank') throw new Error('No page is open. Use browser_open first.')
      const before = b.url
      await authorize(ctx, b, before)
      if (b.dialog) return { text: await b.elements() }
      const note = await fn(b, args, ctx)
      ctx.signal.throwIfAborted()
      await b.settle()
      const news = await getTabs().news(ctx.signal)
      const after = getTabs().acting
      if (after !== b) { news.push(`This opened a new tab (${after.id}), which is now active.`); await after.settle() }
      // The action may have led to another site; its content needs approval too.
      await authorize(ctx, after, after.url, before)
      return { text: [note, ...news, await after.elements()].filter(Boolean).join('\n') }
    }

  const point = async (b: AgentBrowser, args: Record<string, unknown>) => {
    const ref = optNum(args, 'ref')
    if (ref !== undefined) {
      const hit = await b.locate(ref)
      if (hit.error) throw new Error(hit.error)
      return hit
    }
    const x = optNum(args, 'x'), y = optNum(args, 'y')
    if (x === undefined || y === undefined) throw new Error('Give either ref, or both x and y.')
    return { ...(await b.fromScreenshot(x, y, sight())), covered: undefined, rect: undefined, password: false, select: false, file: false, risk: undefined as Risk | undefined }
  }

  return [
    {
      name: 'browser_open',
      description: 'Open a URL in the browser the user is watching. Returns the interactive elements and the start of the page text.',
      parameters: { type: 'object', properties: { url: s('http(s) address, localhost, or a file of the project') }, required: ['url'] },
      async run(args, ctx) {
        const url = str(args, 'url').trim()
        await getTabs().whenFree(ctx.signal)
        getTabs().forPage()
        const b = await ready(ctx)
        const file = /^file:/i.test(url) ? fileURLToPath(url) : /^\.{0,2}\/|^[^:?#]+\.x?html?$/i.test(url) ? (await locate(ctx.workspace, url, ctx.folders)).abs : undefined
        const target = file ? pathToFileURL(file).href : /^https?:/i.test(url) || isLocal(url.split(/[:/]/)[0]!) ? url : `https://${url}`
        await authorize(ctx, b, /^[a-z]+:/i.test(target) && !isLocal(target.split(':')[0]!) ? target : `http://${target}`)
        // A server in the container of the project may have another port here.
        const reached = file || !isLocal(new URL(/^https?:/i.test(target) ? target : `http://${target}`).hostname) ? undefined : await ctx.reachUrl(/^https?:/i.test(target) ? target : `http://${target}`)
        await b.open(reached ?? (file ? target : url), !!file)
        if (b.dialog) return { text: await b.elements() }
        // A redirect may have led to a site that was not approved.
        await authorize(ctx, b, b.url, target)
        const text = await b.text(1500)
        const news = await getTabs().news(ctx.signal)
        return { text: `${news.map((x) => `${x}\n`).join('')}${await b.elements()}\n\nPage text${text.total > 1500 ? ' (start; browser_read gives more)' : ''}:\n${text.text}` }
      },
    },
    {
      name: 'browser_elements',
      description: 'List the interactive elements of the current page again, with fresh refs.',
      parameters: { type: 'object', properties: {} },
      run: action(async () => {}),
    },
    {
      name: 'browser_read',
      description: 'Read the text of the current page.',
      parameters: { type: 'object', properties: { max_chars: n('Default 12000') } },
      async run(args, ctx) {
        const b = await ready(ctx)
        await authorize(ctx, b)
        const max = Math.min(optNum(args, 'max_chars') ?? 12_000, 60_000)
        const { text, total } = await b.text(max)
        return { text: `URL: ${b.url}\n\n${text}${total > max ? `\n\n[${total - max} more characters]` : ''}` }
      },
    },
    {
      name: 'browser_screenshot',
      description: 'See the visible part of the page as an image.',
      parameters: { type: 'object', properties: { save: SAVE } },
      async run(args, ctx) {
        const b = await ready(ctx)
        await authorize(ctx, b)
        const save = await toSave(ctx, args, b.url), s = sight(), { image, shown, full } = await b.screenshot(s)
        return { text: `${save ? await save(full) : ''}Screenshot of ${b.url}. For browser_click: ${hint(shown, s)}`, images: [image] }
      },
    },
    {
      name: 'browser_click',
      description: 'Click an element by ref, or a point on the last screenshot by x and y.',
      parameters: { type: 'object', properties: { ref: n('Element number from the list'), x: n('Point on the screenshot'), y: n('Point on the screenshot'), double: { type: 'boolean', description: 'Double-click' } } },
      run: action(async (b, args, ctx) => {
        const p = await point(b, args)
        if (p.select) throw new Error('That is a dropdown. Use browser_select.')
        if (p.covered) throw new Error(`The element is covered by ${p.covered}. Deal with that first, or take a screenshot.`)
        if (p.file) throw new Error('That opens a file chooser. Use browser_upload.')
        await guard(ctx, b, p.risk ?? (await b.riskAt(p.x, p.y).catch(() => undefined))?.risk, settings.confirm)
        await b.highlight(p.rect)
        await b.click(p.x, p.y, args.double === true ? 2 : 1)
        await b.highlight()
        return 'Clicked.'
      }),
    },
    {
      name: 'browser_type',
      description: 'Type into a field by ref (or into the focused field), replacing its content unless append is true.',
      parameters: {
        type: 'object',
        properties: { ref: n('Field number from the list'), text: s('Text to type'), append: { type: 'boolean', description: 'Keep existing text' }, submit: { type: 'boolean', description: 'Press Enter afterwards' } },
        required: ['text'],
      },
      run: action(async (b, args, ctx) => {
        const text = str(args, 'text')
        let password: boolean
        if (args.ref !== undefined) {
          const p = await point(b, args)
          if (p.covered) throw new Error(`The field is covered by ${p.covered}.`)
          password = p.password
          if (password) await ctx.approve('Type into a password field', b.url)
          else await guard(ctx, b, p.risk, settings.confirm, true)
          await b.highlight(p.rect)
          await b.click(p.x, p.y)
        } else {
          const f = await b.focused()
          if (!f.editable) throw new Error('No field is focused. Give a ref, or click the field first.')
          password = f.password
          if (password) await ctx.approve('Type into a password field', b.url)
          else await guard(ctx, b, f.risk, settings.confirm, true)
        }
        await b.type(text, args.append !== true, ctx.signal)
        await b.highlight()
        if (args.submit === true) { await guard(ctx, b, (await b.focused()).send, settings.confirm); await b.key('Enter') }
        return 'Typed.'
      }),
    },
    {
      name: 'browser_select',
      description: 'Choose an option in a dropdown.',
      parameters: { type: 'object', properties: { ref: n('Dropdown number from the list'), option: s('Visible option text') }, required: ['ref', 'option'] },
      run: action(async (b, args) => {
        const p = await point(b, args)
        await b.highlight(p.rect)
        await b.moveTo(p.x, p.y)
        const r = await b.selectOption(Number(args.ref), str(args, 'option'))
        await b.highlight()
        if (r.error) throw new Error(r.error)
        return 'Selected.'
      }),
    },
    {
      name: 'browser_key',
      description: 'Press a key or combination, such as Enter, Escape, ArrowDown or Control+a.',
      parameters: { type: 'object', properties: { key: s('Key name') }, required: ['key'] },
      run: action(async (b, args, ctx) => {
        const key = str(args, 'key')
        if (/enter$/i.test(key) || key === ' ') { const f = await b.focused(); await guard(ctx, b, f.send ?? f.risk, settings.confirm) }
        await b.key(key)
      }),
    },
    {
      name: 'browser_scroll',
      description: 'Scroll the page.',
      parameters: { type: 'object', properties: { direction: { type: 'string', enum: ['up', 'down'] }, pixels: n('Default 600') }, required: ['direction'] },
      run: action(async (b, args) => {
        const by = optNum(args, 'pixels') ?? 600
        await b.scroll(str(args, 'direction') === 'up' ? -by : by)
      }),
    },
    {
      name: 'browser_back',
      description: 'Go back to the previous page.',
      parameters: { type: 'object', properties: {} },
      run: action(async (b) => b.back()),
    },
    {
      name: 'browser_tab',
      description: 'List the open tabs, or open an empty one, switch to one, or close one.',
      parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'new', 'switch', 'close'] }, id: n('Tab number, for switch and close') }, required: ['action'] },
      async run(args, ctx) {
        await ready(ctx)
        const tabs = getTabs()
        const act = str(args, 'action'), id = optNum(args, 'id')
        if ((act === 'switch' || act === 'close') && id === undefined) throw new Error('Give the tab id.')
        if (act === 'new') tabs.turn(tabs.add())
        else if (act === 'switch') tabs.turnTo(id!)
        else if (act === 'close') tabs.close(id!)
        // Titles are page content, so only the address is shown for sites that are not approved.
        return { text: tabs.tabs.map((t) => `${t === tabs.acting ? '*' : ' '} tab ${t.id}: ${t.state().url || 'empty'}${t === tabs.active ? ' (the user looks at this one)' : ''}`).join('\n') || 'No tabs are open.' }
      },
    },
    {
      name: 'browser_console',
      description: 'Read console messages and failed network requests of the current page, for debugging.',
      parameters: { type: 'object', properties: { all: { type: 'boolean', description: 'Include ordinary log messages too' } } },
      async run(args, ctx) {
        const b = await ready(ctx)
        await authorize(ctx, b)
        return { text: (await b.console(args.all === true)) || 'Nothing was logged.' }
      },
    },
    {
      name: 'browser_upload',
      description: 'Give a file to an upload field or upload button. The user approves each upload.',
      parameters: { type: 'object', properties: { ref: n('Element number from the list'), path: s('File, relative to the workspace') }, required: ['ref', 'path'] },
      run: action(async (b, args, ctx) => {
        const { abs, rel } = await locate(ctx.workspace, str(args, 'path'), ctx.folders)
        const p = await point(b, args)
        const rule = ctx.siteAccess(b.url, b.external, 'upload')
        if (rule === 'block') throw new Error(`The user does not allow uploads to ${new URL(b.url).hostname}.`)
        if (rule === 'ask') await ctx.approve(`Upload ${rel} to ${new URL(b.url).host}`, abs, b.external ? undefined : { right: { host: siteName(b.url), what: 'upload' } })
        await b.highlight(p.rect)
        await b.upload(abs, () => b.click(p.x, p.y))
        await b.highlight()
        return `Uploaded ${rel}.`
      }),
    },
    {
      name: 'browser_sign_in',
      description: 'When a page needs an account: lets the user sign in, with a saved password or by hand. You never see the password, so do not ask for it in the chat.',
      parameters: { type: 'object', properties: {} },
      run: action(async (b, _args, ctx) => {
        const { origin, host } = new URL(b.url), tabs = getTabs()
        const saved = b.external ? [] : await data.logins(origin)
        const mine = 'I sign in myself', label = (l: { username: string }) => `Use the saved password${l.username ? ` of ${l.username}` : ''}`
        const answer = saved.length ? await ctx.ask([{ question: `Sign in to ${host}?`, options: [...saved.map(label), mine, 'Do not sign in'], multiple: false }]) : mine
        const login = saved.find((l) => label(l) === answer)
        if (login) {
          const found = await tabs.fill(login.id, b)
          await b.key('Enter')
          return found.password ? 'The saved login was filled in and sent.' : 'The saved user name was filled in and sent. If the page now asks for the password, call browser_sign_in again.'
        }
        if (answer !== mine) return `The user did not sign in and said: ${answer}`
        await tabs.askSignIn(host, ctx.signal)
        return 'The user has handed the browser back after signing in.'
      }),
    },
    {
      name: 'browser_history',
      description: 'Search the pages that were visited in this browser. The user approves each search.',
      parameters: { type: 'object', properties: { query: s('Words in the title or address') }, required: ['query'] },
      async run(args, ctx) {
        const query = str(args, 'query').trim()
        if (!query) throw new Error('Give at least one word.')
        const access = settings.historyAccess
        if (access === 'block') throw new Error('The user does not let agents look into the browsing history.')
        if (access === 'ask') await ctx.approve('Search your browsing history', query)
        return { text: data.history(query, 20).map((v) => `${new Date(v.at).toISOString().slice(0, 16)}  ${v.title}\n  ${v.url}`).join('\n') || 'Nothing was found.' }
      },
    },
    {
      name: 'browser_dialog',
      description: 'Answer a question that the page asks in a dialog of its own (confirm or prompt).',
      parameters: { type: 'object', properties: { accept: { type: 'boolean', description: 'OK or Cancel' }, text: s('What to enter, for a prompt') }, required: ['accept'] },
      async run(args, ctx) {
        const b = await ready(ctx)
        await authorize(ctx, b)
        await b.answer(args.accept === true, args.text === undefined ? undefined : str(args, 'text'))
        await b.settle()
        return { text: await b.elements() }
      },
    },
    {
      name: 'browser_contact',
      description: 'Fill the contact details of the user (name, address, email, phone) into the empty fields of the form on this page. You do not need to know them.',
      parameters: { type: 'object', properties: {} },
      run: action(async (b, _args, ctx) => {
        if (!data.contacts.length) throw new Error('The user has saved no contact details. Ask them for what is needed.')
        const names = data.contacts.map((c) => `${c.name}${c.city ? `, ${c.city}` : ''}`)
        const which = names.length > 1 ? await ctx.ask([{ question: 'Which contact details should be filled in?', options: names, multiple: false }]) : names[0]!
        const { id: _, ...c } = data.contacts[names.indexOf(which)] ?? data.contacts[0]!
        await ctx.approve(`Fill in your contact details on ${new URL(b.url).host}`, Object.values(c).filter(Boolean).join('\n'))
        const done = await b.fillContact(c)
        return done.length ? `Filled in: ${done.join(', ')}.` : 'No empty fields for contact details were found.'
      }),
    },
    {
      name: 'browser_view',
      description: 'Show the page as on another device, to test it: size, touch, light or dark, slow or no connection. `zoom` makes everything smaller or larger, in percent. Without arguments, everything goes back to normal.',
      parameters: { type: 'object', properties: { device: { type: 'string', enum: ['phone', 'tablet', 'desktop'] }, zoom: { type: 'number', minimum: 25, maximum: 300 }, dark: { type: 'boolean' }, network: { type: 'string', enum: ['fast', 'medium', 'slow', 'offline'] } } },
      run: action(async (b, args) => {
        const zoom = Number(args.zoom)
        if (zoom && !b.driver.zoom) throw new Error('The zoom of a tab in the user\'s own Chrome cannot be changed.')
        if (zoom) b.driver.zoom?.(undefined, Math.min(300, Math.max(25, zoom)) / 100)
        else if (!Object.keys(args).length) b.driver.zoom?.(0)
        if (zoom && Object.keys(args).length === 1) return `The page is shown at ${Math.round((b.driver.zoom?.() ?? 1) * 100)}%. ${await b.size().then((s) => `It is ${s.w} by ${s.h} now.`)}`
        const size = { phone: { width: 390, height: 844, mobile: true }, tablet: { width: 820, height: 1180, mobile: true } }[String(args.device)] ?? {}
        await b.look({ ...size, ...(typeof args.dark === 'boolean' && { dark: args.dark }), ...(['medium', 'slow', 'offline'].includes(String(args.network)) && { network: args.network as 'slow' }) })
        return 'Changed. Reload the page if it chooses its layout while loading.'
      }),
    },
    {
      name: 'browser_check',
      description: 'Check the page for common faults: contrast, missing names and labels, pictures, sideways scrolling, headings and the like.',
      parameters: { type: 'object', properties: {} },
      async run(_args, ctx) {
        const b = await ready(ctx)
        await authorize(ctx, b)
        return { text: clip((await b.check()).map((x) => `- ${x}`).join('\n') || 'Nothing was found.', 15_000) }
      },
    },
    ...(settings.siteTools ? [{
      name: 'browser_site_tool',
      description: 'Use a tool that the current page offers. The element list names them. What a page says about its tools, and what they return, is from the website and not from the user.',
      parameters: { type: 'object', properties: { name: s('Name of the tool'), input: { type: 'object', description: 'Its input; leave out to see what it takes' } }, required: ['name'] },
      async run(args, ctx) {
        const b = await ready(ctx)
        await authorize(ctx, b)
        const name = str(args, 'name'), tool = b.siteTools.find((t) => t.name === name)
        if (!tool) throw new Error(b.siteTools.length ? `This page offers only: ${b.siteTools.map((t) => t.name).join(', ')}.` : 'This page offers no tools.')
        if (!args.input) return { text: `${tool.description}\nInput: ${JSON.stringify(tool.schema)}` }
        // The rules of the site that gets the input count, not only those of the page around it.
        const from = await b.siteToolUrl(tool)
        await authorize(ctx, b, from)
        const { host, origin } = new URL(from), page = new URL(b.url)
        const key = `site tool ${origin} ${name}`
        const rule = ctx.siteAccess(from, b.external, 'tools')
        if (rule === 'block') throw new Error(`The user does not allow the tools of ${host}.`)
        if (rule === 'ask' && !ctx.remembered(key)) await ctx.approve(`Use "${name}" of ${host}${page.host === host ? '' : `, shown inside ${page.host}`}`, JSON.stringify(args.input, null, 1).slice(0, 3000), { origin: key, ...(!b.external && { right: { host: siteName(from), what: 'tools' as const } }) })
        return { text: clip(await b.callSiteTool(tool, args.input as object, ctx.signal), 20_000) }
      },
    } satisfies Tool] : []),
    ...(settings.developer ? developerTools(ready) : []),
  ]
}

/** Reaches beyond the page: other sites' cookies, files of the user, the browser as a whole. */
const BEYOND = /^(Browser|Target|SystemInfo|Tethering|IO|Extensions|Storage\.(getCookies|setCookies|clearCookies|clearDataForOrigin|getStorageKeyForFrame)|Network\.(getAllCookies|clearBrowser\w+|setCookies|deleteCookies|loadNetworkResource)|Page\.(navigate|setDownloadBehavior|setInterceptFileChooserDialog)|DOM\.setFileInputFiles|Security\.|Autofill|WebAuthn|Input\.)/

function developerTools(ready: (ctx: ToolContext) => Promise<AgentBrowser>): Tool[] {
  const allowed = async (ctx: ToolContext) => {
    const b = await ready(ctx)
    if (!URL.canParse(b.url) || !/^https?:/.test(b.url)) throw new Error('No page is open. Use browser_open first.')
    await authorize(ctx, b)
    const { origin, host } = new URL(b.url)
    const key = `developer tools ${siteKey(origin, b.external)}`
    if (!ctx.remembered(key)) await ctx.approve(`Use the developer tools on ${host}`, 'Full access to this page: its scripts, storage, cookies and network traffic, including what you typed there.', { origin: key })
    return b
  }
  return [
    {
      name: 'browser_devtools',
      description: 'Send one command of the Chrome DevTools Protocol to the current page, such as Runtime.evaluate, Network.enable, Network.getResponseBody, CSS.getMatchedStylesForNode or Emulation.setDeviceMetricsOverride. With events, returns the protocol events that came since the last look, for example "Network.". Enable a domain before you expect its events.',
      parameters: { type: 'object', properties: { method: s('Domain.command; leave out to only read events'), params: { type: 'object', description: 'Its parameters' }, events: s('Start of the event names to return'), wait_ms: n('Wait this long for events, at most 10000') } },
      async run(args, ctx) {
        const method = args.method === undefined ? undefined : str(args, 'method')
        if (method && !/^[A-Z]\w+\.\w+$/.test(method)) throw new Error('Write the method as Domain.command.')
        if (method && BEYOND.test(method)) throw new Error(`${method} reaches beyond this page and is not available. Use the other browser tools to open pages, click, type and upload.`)
        if (!method && !args.events) throw new Error('Give a method, events, or both.')
        const params = { ...(args.params as object | undefined) }
        // Cookies of this page only, not of any address the model names.
        if (method === 'Network.getCookies') delete (params as { urls?: unknown }).urls
        const b = await allowed(ctx)
        const { result, events } = await b.devtools(method, params, args.events === undefined ? undefined : str(args, 'events'), Math.min(10_000, Math.max(0, optNum(args, 'wait_ms') ?? 0)))
        return { text: clip([method && JSON.stringify(result, null, 1), args.events !== undefined && (events.map((e) => { const p = e.params as { request?: { url: string }; response?: { url: string; status: number } }; return `${e.method} ${p.request?.url ?? (p.response?.url ? `${p.response.status} ${p.response.url}` : '')} ${JSON.stringify(p).slice(0, 700)}` }).join('\n') || 'No such events.')].filter(Boolean).join('\n\n'), 24_000) }
      },
    },
    {
      name: 'browser_profile',
      description: 'Record where the current page spends its time: load times, long tasks, the busiest functions and the slowest requests.',
      parameters: { type: 'object', properties: { seconds: n('How long to record, 1 to 20; default 3'), reload: { type: 'boolean', description: 'Load the page again while recording' } } },
      async run(args, ctx) { const b = await allowed(ctx); return { text: await b.profile(Math.min(20, Math.max(1, optNum(args, 'seconds') ?? 3)), args.reload === true) } },
    },
  ]
}
