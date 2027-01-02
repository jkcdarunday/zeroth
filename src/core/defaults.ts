import { RELEASES } from '../shared/brand'
import type { FileRule, Profile, ProjectSettings, ProviderConfig, ScheduledTask, Settings } from '../shared/types'

/** What holds until the user chooses something else. */
export const DEFAULTS: Settings = {
  providers: [
    { id: 'llama', name: 'llama-server', kind: 'llama-server', options: { baseUrl: process.env.ZEROTH_LLAMA_URL ?? 'http://127.0.0.1:8080' } },
    { id: 'ollama', name: 'Ollama', kind: 'ollama', options: { baseUrl: process.env.ZEROTH_OLLAMA_URL ?? 'http://127.0.0.1:11434' } },
  ],
  rules: [],
  enabledExtensions: [],
  defaultApprovalMode: 'review',
  defaultEffort: 'default',
  coordinateSpace: 'pixel',
  contextLimit: 0, modelSettings: {}, tools: { light: 'auto', off: [] },
  requestTimeoutSec: 600,
  goalMaxTurns: 25,
  recentWorkspaces: [],
  sidebar: { sections: [], recents: 'all', hide: ['scheduled', 'pulls', 'sites', 'security', 'models'], order: ['plugins', 'library', 'space', 'dots', 'scheduled', 'pulls', 'sites', 'security', 'models'], group: 'project', sort: 'updated' },
  instructions: '', instructionNames: ['CLAUDE.md', 'GEMINI.md'], instructionLimit: 32_000, compactAt: 80, compactPrompt: '',
  mcpServers: [],
  mcpAllowed: [],
  hooks: [], presets: [], codeServers: { on: true, off: [] },
  projects: {},
  tasks: [],
  trusted: {},
  plugins: {},
  theme: 'dark',
  siteRules: { defaults: { browse: 'ask', download: 'ask', upload: 'ask', tools: 'ask' }, sites: [] },
  browser: { commentPictures: true, rights: { location: 'ask', notifications: 'block', clipboard: 'ask', popups: 'ask', scripts: 'allow', sound: 'allow' }, siteRights: [], place: '', ownTab: true, desktopWidth: true, confirm: 'pay', fetch: true, extensions: [], passwordTools: [], links: 'inside', search: 'https://duckduckgo.com/?q=%s', downloads: '', askDownloads: false, passwords: true, siteTools: true, developer: false, agent: true, fullUrl: false, privacy: false, localLinks: 'inside', historyAccess: 'ask', camera: 'ask', microphone: 'ask' },
  commandHosts: [],
  maxCopies: 15,
  editor: '',
  shortcuts: {},
  searchUrl: '', searchHere: false,
  imageServer: { url: '', api: 'openai' },
  speechServer: { url: '', api: 'whisper.cpp' },
  computerUse: false, android: { on: undefined, idle: 10, system: '', sdk: '', screen: 'small', width: 1080, height: 1920, density: 420, memory: 2048, cores: 0, storage: 6, graphics: 'auto', camera: 'made-up', sound: true, shell: true, resume: true, language: '', location: '', network: 'full', animations: true, fps: 60, video: 'normal', args: '' },
  computerInFront: false,
  selectKey: '', sendWith: 'enter', followUp: 'steer', sounds: 0, sound: 'chime', memories: { use: false, create: false, tools: true, idle: 20, days: 30, forget: 0, tidy: true }, suggestions: { start: true, followUp: false }, recap: { on: true, minutes: 3 }, git: { reviewRules: '', branchPrefix: '', commitRules: '', pullRules: '', forcePush: false, mergeMethod: 'merge', draft: false, archiveMerged: false, review: 'here' }, voiceServer: { url: '' }, layout: 'full', history: { on: false, pictures: false, sumUp: false, days: 14, exclude: [] }, language: '', keepRunning: true, trayTold: false, importFrom: [], importNot: {}, quickKey: process.env.WAYLAND_DISPLAY ? '' : 'Alt+Super+P', appshotKey: '', pet: '', pets: [], petSize: 62, profile: { name: '', about: '', picture: '' }, terminalShell: '', outputLines: 0, desktopAllowed: [], desktopBlocked: [],
  appearance: {}, skillsOff: [], catalogues: [],
  chromeAddress: 'http://127.0.0.1:9222',
  recordBrowser: true,
  goalJudge: true,
  privateFiles: ['.env', '.env.*', '!.env.example', '!.env.sample', '*.pem', '*.key', 'id_rsa*', 'id_ed25519*'],
  sshHosts: [],
  remoteControl: { on: false, anywhere: false, address: '127.0.0.1', port: 47800, https: false, cert: '', key: '', may: [] },
  channels: [],
  devices: [],
  notify: 'unfocused',
  notifyAbout: { approvals: true, questions: true },
  copies: { folder: '', fetch: false, tidy: true, confirm: true },
  startScreen: 'last', welcomed: false, terminals: 'side',
  fullView: false,
  chatsFolder: '',
  projectsFolder: '',
  openFiles: 'here',
  archiveAfter: 0,
  compressHistory: true,
  efforts: ['default', 'low', 'medium', 'high', 'xhigh'],
  persistent: false, threadMessages: true, stopCircles: true, retries: 4, questionMinutes: 0, openMade: true,
  fullAccess: true, profiles: [], fileRules: [], commandNet: 'ask', commandPorts: [], windowsSandbox: false, photos: [], commandEnv: { pass: 'safe', keep: [], drop: [], set: {} }, modesOff: [], reviewer: { policy: '', risk: 'medium', limit: 3 }, lockdown: false, trustNew: false,
  updates: { url: RELEASES }, telemetry: { url: '', content: false }, certificates: '', proxy: '',
  pluginsOn: true,
  helpers: true,
  showContext: true, statusLine: { on: true, items: ['project', 'branch', 'changes', 'context', 'speed', 'cache', 'time', 'goal', 'plan'], command: '' },
  formatted: true,
  confetti: false,
  voice: { microphone: '', hotkey: '', live: false, lower: true, words: [], keep: true, interrupt: true, approve: false, captions: true, speed: 1 },
  verbosity: '',
  style: { tone: '', warmth: '', enthusiasm: '', emoji: '', lists: '', writing: '', useWriting: false },
  preventSleep: true,
}

/** Settings without a usual value, so that they are not taken for spelling mistakes. */
const OPTIONAL = ['defaultProfile', 'defaultModel', 'subagentModel', 'planModel', 'sites']
const isGroup = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Fills in what a file does not say, one level deep. */
export function withDefaults(kept: Partial<Settings>, defaults: Settings = DEFAULTS): Settings {
  const all: Record<string, unknown> = { ...defaults, ...kept }
  for (const [k, v] of Object.entries(defaults)) if (isGroup(v)) all[k] = { ...v, ...(isGroup(all[k]) ? all[k] : {}) }
  return all as unknown as Settings
}
/** What the entries of lists and the settings of projects can hold. The types see to it that nothing is missing here. */
const SHAPES: { providers: Names<ProviderConfig>; profiles: Names<Profile>; fileRules: Names<FileRule>; projects: Names<ProjectSettings>; tasks: Names<ScheduledTask> } = {
  providers: { id: 1, name: 1, kind: 1, options: 1, via: 1, request: 1 },
  profiles: { id: 1, name: 1, mode: 1, files: 1, net: 1, hosts: 1 },
  fileRules: { path: 1, access: 1 },
  projects: { pluginsOff: 1, skillsOff: 1, trust: 1, name: 1, pinned: 1, ownBrowser: 1, folders: 1, setup: 1, editor: 1, vars: 1, environments: 1, environment: 1, actions: 1, approvalMode: 1, profile: 1, model: 1, effort: 1, verbosity: 1, container: 1, containerKeeps: 1, containerOffline: 1, containerSetup: 1 },
  tasks: { id: 1, name: 1, prompt: 1, cron: 1, enabled: 1, project: 1, projects: 1, threadId: 1, worktree: 1, approvalMode: 1, model: 1, lastRun: 1, lastThread: 1, lastThreads: 1, effort: 1, event: 1, seen: 1, runs: 1 },
}
type Names<T> = Record<keyof Required<T>, 1>
/** Names in a file that mean nothing here. */
export function unknownSettings(kept: object): string[] {
  const groups = Object.entries(DEFAULTS).filter(([, v]) => isGroup(v) && Object.keys(v).length)
  return Object.entries(kept).flatMap(([k, v]) => {
    if (!(k in DEFAULTS)) return OPTIONAL.includes(k) ? [] : [k]
    const known = groups.find(([g]) => g === k)?.[1], shape = SHAPES[k as keyof typeof SHAPES]
    if (shape && v && typeof v === 'object') return Object.entries(v).flatMap(([at, x]) => (isGroup(x) ? Object.keys(x).filter((n) => !(n in shape)).map((n) => `${k}.${typeof x.name === 'string' ? x.name : at}.${n}`) : []))
    // imageServer and the like have optional parts, which only the types know.
    return known && isGroup(v) && !/Server$/.test(k) ? Object.keys(v).filter((x) => !(x in (known as object))).map((x) => `${k}.${x}`) : []
  })
}
