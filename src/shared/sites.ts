/** Who may open a site: only this computer, whoever has the link, whoever knows the password, or everyone who can reach this computer. */
export type SiteSharing = 'me' | 'link' | 'password' | 'all'
export interface SiteVersion { id: string; at: number; note: string; size: number; files: number; commit?: string }
export interface Site {
  id: string; name: string; made: number
  /** The project it is made from. */
  folder: string
  /** Makes the files that are served; run in the project. */
  build: string
  /** What is served, within the project. */
  output: string
  /** Starts a server of its own, which listens on $PORT. Empty for files only. */
  start: string
  /** Any address without a file shows the first page, for apps that have their own addresses. */
  single: boolean
  port: number; sharing: SiteSharing; https: boolean
  /** Where a proxy of the user's makes it known, such as https://example.com. */
  address: string
  env: { name: string; value: string }[]
  versions: SiteVersion[]
  /** The version that is served. */
  live?: string
}
export interface SiteState extends Site { running: boolean; error?: string; urls: string[]; busy?: string; log: string; dataSize: number; visits: { day: string; views: number; visitors: number }[]; top: [string, number][]; /** Has a password. */ locked: boolean }
export type SiteChange = Partial<Pick<Site, 'name' | 'build' | 'output' | 'start' | 'single' | 'port' | 'sharing' | 'https' | 'address' | 'env'>> & { password?: string; /** Old links stop working. */ renew?: boolean }
export interface SiteGuess { name: string; build: string; output: string; start: string; single: boolean; why: string; fits: boolean }

const page = (title: string, body: string, css = '') => `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>${title}</title>\n  <style>\n    :root { color-scheme: light dark; }\n    body { font: 17px/1.6 system-ui, sans-serif; max-width: 760px; margin: 8vh auto; padding: 0 20px; }\n${css}  </style>\n</head>\n<body>\n${body}\n</body>\n</html>\n`
export const STARTERS: { name: string; files: Record<string, string>; start?: string }[] = [
  { name: 'One page', files: { 'index.html': page('Hello', '  <h1>Hello</h1>\n  <p>Say here what this is about.</p>') } },
  { name: 'List that is kept', start: 'node server.mjs', files: {
    'server.mjs': `import { createServer } from 'node:http'\nimport { readFile } from 'node:fs/promises'\nimport path from 'node:path'\nimport { DatabaseSync } from 'node:sqlite'\n\n// DATA_DIR stays when a new version is published.\nconst db = new DatabaseSync(path.join(process.env.DATA_DIR ?? '.', 'data.db'))\ndb.exec('create table if not exists items (id integer primary key, text text not null)')\n\ncreateServer(async (req, res) => {\n  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(body) }\n  if (req.url === '/items' && req.method === 'GET') return send(200, JSON.stringify(db.prepare('select * from items order by id desc').all()))\n  if (req.url === '/items' && req.method === 'POST') {\n    let text = ''\n    for await (const part of req) { text += part; if (text.length > 10_000) return send(413, '{}') }\n    db.prepare('insert into items (text) values (?)').run(text)\n    return send(201, '{}')\n  }\n  if (req.url === '/') return send(200, await readFile(new URL('./index.html', import.meta.url)), 'text/html; charset=utf-8')\n  send(404, '{}')\n}).listen(Number(process.env.PORT ?? 3000), '127.0.0.1')\n`,
    'index.html': page('List', `  <h1>List</h1>\n  <form><input name="text" required autofocus> <button>Add</button></form>\n  <ul></ul>\n  <script>\n    const show = async () => { document.querySelector('ul').replaceChildren(...(await (await fetch('items')).json()).map((x) => Object.assign(document.createElement('li'), { textContent: x.text }))) }\n    document.querySelector('form').onsubmit = async (e) => { e.preventDefault(); await fetch('items', { method: 'POST', body: e.target.text.value }); e.target.reset(); show() }\n    show()\n  </script>`) } },
  { name: 'Small dashboard', files: { 'index.html': page('Dashboard', `  <h1>Dashboard</h1>\n  <div class="cards"></div>\n  <script>\n    fetch('data.json').then((r) => r.json()).then((d) => { document.querySelector('.cards').innerHTML = ''; for (const x of d) { const c = document.createElement('div'); c.append(Object.assign(document.createElement('b'), { textContent: x.value }), x.name); document.querySelector('.cards').append(c) } })\n  </script>`, '    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 14px; }\n    .cards div { border: 1px solid #8884; border-radius: 12px; padding: 16px; }\n    .cards b { display: block; font-size: 28px; }\n'), 'data.json': '[{ "name": "Visitors", "value": 128 }, { "name": "Orders", "value": 9 }]\n' } },
]
