import type { AndroidFrame, AndroidOffer, AndroidState, AndroidSystem } from './android'
import type { LISTS, SERVERS } from '../core/suggested'
import type { Trial, LlamaVariant, ModelsState, OfferedFamily, OfferedModel } from './models'
import type { CodeServer, FolderLoss, ImageData, ModelRef, FoundServer, ContainerInfo, SearchServer, ShippedExtension, StatusInfo, ContextUse, InstalledInfo, ServerPrompt } from './types'
import type { UpdateInfo, MadeThing, Finding, ProjectEnvironment, ScheduledTask, QueuedMessage, ApprovalDecision, ApprovalRequest, ForgetHistory, Bookmark, BrowserExtension, Contact, PasswordTool, BrowserDownload, BrowserVisit, Catalogue, ChromeTab, ClearBrowserData, DeepLink, ThreadStart, EditorInfo, EngineEvent, ExtensionInfo, McpStatus, HelperTool, HistoryEntry, ImportItem, Memory, ModelInfo, PackInfo, PageAction, PageHosts, PageInfo, PluginInfo, PullDetail, PullFilter, PullReview, PullSummary, Recording, Rect, ReviewScope, RunStatus, SavedLogin, Settings, SkillInfo, Judged, Statistics, StorageInfo, Suggestion, TerminalInfo, TextFile, Thread, ThreadMeta, VoiceTake } from './types'

import type { Dot, DotChange, DotLook } from './dots'
import type { PageAsk, PageChange, PageMeta } from './pages'
import type { SiteChange, SiteGuess, SiteState } from './sites'
import type { ScanRequest, SecurityChange, SecurityFormat, SecurityState } from './security'

export interface AppState { settings: Settings; threads: ThreadMeta[]; extensions: ExtensionInfo[]; extensionsDir: string; shipped: ShippedExtension[]; dataDir: string; sandbox: boolean; approvals: ApprovalRequest[]; hosts: HostInfo[]; editors: EditorInfo[]; /** Settings in the file that mean nothing here. */ unknown: string[]; /** What went wrong at the start. */ problem?: string; /** Settings that an administrator decided. */ managed?: string[] }
/** Another computer of the user's, reached over SSH. */
export interface HostInfo { name: string; status: 'off' | 'connecting' | 'on'; error?: string; sandbox?: boolean; /** Ports there that are reachable here. */ ports?: { port: number; local: number }[] }
export interface RemoteInfo { running: boolean; error?: string; addresses: string[]; /** Devices have to be told to trust its certificate. */ ownAuthority?: boolean }
export interface RepoInfo { branch?: string; branches: string[]; staged: number; ahead: number; hasRemote: boolean; defaultBranch?: string; lastCommit?: string; log?: { id: string; title: string; at: number; who: string }[] }
export interface Changes { repo?: RepoInfo; diff: string }
export interface NewThreadOptions extends ThreadStart { /** Decided now, carried out with the first message. */ start?: ThreadStart; temporary?: boolean; /** These only for chats without a project. */ webOnly?: boolean; noTools?: boolean }
export interface TextHit { file: string; line: number; text: string }
export type GitAction =
  | { type: 'stage' | 'unstage' | 'revert'; scope: ReviewScope; file?: string; patch?: string }
  | { type: 'commit'; message: string; /** Changes the last one instead. */ amend?: boolean; /** With what is not staged. */ all?: boolean }
  | { type: 'switch'; name: string }
  | { type: 'branch'; name: string }
  | { type: 'pull-request'; title: string; body: string }
  | { type: 'push'; force?: boolean }
  | { type: 'apply-to-project' | 'undo-revert' | 'init' }

/** How far somebody who watches a page has scrolled it, and where. */
export interface FarWay { drag: { x: number; y: number }; at: { x: number; y: number }; as: string; n: number }

/** Every call the UI can make. Main implements this; the preload forwards it by name. */
export interface Api {
  getState(): Promise<AppState>
  getThread(id: string): Promise<{ thread: Thread; status: RunStatus; terminals: TerminalInfo[] }>
  pickFolder(): Promise<string | undefined>
  projectInfo(project: string): Promise<RepoInfo | undefined>
  /** An empty project makes a chat without one. */
  createThread(project: string, opts?: NewThreadOptions): Promise<Thread>
  updateThread(id: string, patch: Partial<Pick<Thread, 'memories' | 'title' | 'model' | 'approvalMode' | 'effort' | 'pinned' | 'unread' | 'planning' | 'findings' | 'start' | 'profile' | 'grants' | 'recap' | 'follow' | 'persistent' | 'preset' | 'inbox'>>): Promise<void>
  /** Goes on with a thread in another project. */
  moveTo(id: string, project: string): Promise<void>
  /** A conversation beside a thread, which knows it so far and does not interrupt it. */
  sideChat(id: string): Promise<Thread>
  /** The conversation as Markdown. */
  transcript(id: string, withOutput: boolean): Promise<string>
  /** Lines with a text in the files of a thread's folders. */
  searchText(id: string, text: string): Promise<TextHit[]>
  /** Shows a project in the file manager. */
  openFolder(project: string): Promise<void>
  /** What would be gone with the folder of a project on this computer. */
  projectLoss(project: string): Promise<FolderLoss>
  /** Moves the folder of a project to the trash. It is never deleted for good. */
  trashProject(project: string): Promise<void>
  setArchived(id: string, archived: boolean): Promise<void>
  /** With `copyFiles`, the new thread works in a separate copy with the same changes. */
  fork(id: string, upTo?: string, copyFiles?: boolean): Promise<Thread>
  editMessage(id: string, messageId: string, text: string, files?: boolean): Promise<void>
  /** Takes back a message and what followed, with `files` also the changes since. Returns its text. */
  rewind(id: string, messageId: string, files?: boolean): Promise<string>
  /** Has the model answer again, or go on after a break. */
  /** Goes back to another of the answers to the same message. */
  chooseAnswer(id: string, n: number): Promise<void>
  retry(id: string): Promise<void>
  /** Takes a waiting message out and returns it. */
  unqueue(id: string, messageId: string): Promise<QueuedMessage | undefined>
  /** Puts the waiting messages in this order. */
  arrangeQueue(id: string, messageIds: string[]): Promise<void>
  goalLimits(id: string, limits: { maxTurns?: number; maxTokens?: number; maxMinutes?: number }): Promise<void>
  /** Runs a command of the user in the folder of the thread; the agent sees it and its output with the next message. */
  runCommand(id: string, command: string): Promise<void>
  /** Puts a file next to the project's own, in a folder that git ignores. Returns its path. */
  keepFile(id: string, name: string, base64: string): Promise<string>
  /** Thread ids whose conversation contains the text. */
  search(text: string): Promise<{ id: string; excerpt?: string }[]>
  deleteThread(id: string): Promise<void>
  send(id: string, text: string, images?: ImageData[], opts?: { queue?: boolean; files?: TextFile[]; /** Nobody is there to answer questions. */ unattended?: boolean }): Promise<void>
  /** Ends plan mode and starts the work, with optional comments. */
  approvePlan(id: string, comments: string): Promise<void>
  /** Answers a side question without adding it to the thread. */
  aside(id: string, question: string): Promise<string>
  /** Agents from agent files, and having a thread work as one of them. */
  listRoles(id: string): Promise<{ name: string; description: string; readOnly: boolean; model?: string }[]>
  setRole(id: string, name?: string): Promise<void>
  getSkills(id: string): Promise<SkillInfo[]>
  /** All skills, also those switched off, as this thread would see them. */
  allSkills(id?: string): Promise<SkillInfo[]>
  readSkill(name: string, id?: string): Promise<string>
  /** The whole SKILL.md, for changing it. */
  skillSource(name: string, id?: string): Promise<string>
  /** Without a name, a new one is made in the user's own folder. */
  saveSkill(name: string | undefined, text: string, id?: string): Promise<string>
  removeSkill(name: string): Promise<void>
  /** A recipe, which is a workflow of the user in one file, with what it asks for. */
  recipe(name: string): Promise<string>
  saveRecipe(name: string, text: string): Promise<void>
  removeRecipe(name: string): Promise<void>
  /** Copies the skills found there to the user's own, and returns their names. */
  installSkill(source: string): Promise<string[]>
  serverPrompts(id: string): Promise<ServerPrompt[]>
  suggested(): Promise<{ servers: typeof SERVERS; lists: typeof LISTS }>
  pluginDetails(id: string): Promise<PluginInfo>
  lookAtPlugin(source: string, name: string): Promise<PluginInfo>
  createPlugin(name: string, description: string, skills: string[]): Promise<string>
  /** Fetches it again from where it came from. */
  updatePlugin(id: string): Promise<void>
  /** The plugin as a zip file, in base64. */
  packPlugin(id: string): Promise<string>
  /** Project files matching what the user typed after @. */
  /** With `folders` also those, ending in a slash. */
  findFiles(id: string, query: string, folders?: boolean): Promise<string[]>
  readFile(id: string, file: string): Promise<{ text?: string; image?: ImageData; /** Base64 of a document. */ data?: string; /** Sound or video. */ media?: ImageData; note?: string }>
  /** A file as it is, in Base64. Other devices get an address for it instead, where it waits for them. */
  takeFile(id: string, file: string): Promise<string>
  /** Has the user's own LaTeX make a PDF of a file, in Base64. */
  buildTex(id: string, file: string): Promise<string>
  /** The folders in a folder of this or another computer; without one, those of the user's own. */
  listFolders(at: string): Promise<{ at: string; up?: string; names: string[]; git: boolean }>
  changeTasks(tasks: ScheduledTask[]): Promise<void>
  /** What the user does in a page from another device, with places as parts of its width and height. */
  /** From a phone. Places and ways are parts of the page in sight, from 0 to 1. `select` answers with the text once it is `done`, `drag` is the whole way since the look named `as` began, which comes first where it is given as `after`. */
  browserTouch(id: string, what: { click: { x: number; y: number }; after?: FarWay } | { type: string } | { key: string } | { scroll: number } | FarWay | { select: { from: { x: number; y: number }; to: { x: number; y: number } }; done: boolean; after?: FarWay }): Promise<string | void>
  /** What is wrong with channels, by id. */
  channelState(): Promise<Record<string, string>>
  /** A code that the user writes into the chat. */
  connectChannel(id: string): Promise<string>
  testChannel(id: string): Promise<void>
  /** Makes a further folder of a project its main one. */
  setMainFolder(from: string, to: string): Promise<void>
  /** Finds files of a project by name, and lines in them. */
  searchProject(project: string, words: string, text: boolean): Promise<{ files: string[]; lines: TextHit[] }>
  codeServers(): Promise<CodeServer[]>
  listDir(id: string, dir: string): Promise<{ name: string; dir: boolean }[]>
  openExternally(id: string, file: string): Promise<void>
  /** In the container of the project if it has a lasting one, unless `outside`. */
  terminalStart(id: string, action?: string, outside?: boolean): Promise<TerminalInfo>
  terminalReplay(terminal: string): Promise<{ text: string; end: number }>
  terminalWrite(terminal: string, data: string): Promise<void>
  terminalResize(terminal: string, cols: number, rows: number): Promise<void>
  terminalClose(terminal: string): Promise<void>
  mcpStatus(): Promise<McpStatus[]>
  /** MCP servers and hooks that the project itself brings, if any. */
  projectPack(project: string): Promise<PackInfo | undefined>
  trustProject(project: string, hash: string): Promise<void>
  listPlugins(): Promise<PluginInfo[]>
  /** From a folder or an https git address. Installed plugins start switched off. */
  installPlugin(source: string): Promise<string>
  setPlugin(id: string, hash: string | undefined): Promise<void>
  removePlugin(id: string): Promise<void>
  /** The plugins of a list, fetched again when `fresh`. */
  catalogue(source: string, fresh?: boolean): Promise<Catalogue>
  /** Returns the address as it is kept. */
  addCatalogue(source: string): Promise<string>
  removeCatalogue(source: string): Promise<void>
  installFrom(source: string, name: string): Promise<void>
  mcpSignIn(server: string): Promise<void>
  mcpSignOut(server: string): Promise<void>
  mcpRestart(server: string): Promise<void>
  /** The view that belongs to a call of an MCP tool, and what it asks for while it is open. */
  mcpAppPage(id: string, callId: string): Promise<{ html: string; csp?: PageHosts }>
  mcpAppCall(id: string, callId: string, method: 'tools/call' | 'resources/read', params: Record<string, unknown>): Promise<unknown>
  /** Moves the thread between the project folder and a separate copy. Returns a sentence for the user. */
  handOff(id: string): Promise<string>
  /** Goes on with the thread in a folder on another computer, and archives it here. Returns the new thread. */
  moveThread(id: string, project: string): Promise<string>
  /** Where else the project of a thread is, by its history. An empty name is this computer. */
  placesFor(id: string): Promise<{ project: string; name: string }[]>
  /** Makes a port of another computer reachable here, on the port that comes back. */
  forwardPort(host: string, port: number): Promise<number>
  closePort(host: string, port: number): Promise<void>
  /** Answers what ssh asked for while connecting. Nothing gives up. */
  sshQuestions(): Promise<{ id: string; host: string; prompt: string }[]>
  answerSsh(id: string, text?: string): Promise<void>
  listPulls(project: string, filter: PullFilter): Promise<PullSummary[]>
  viewPull(project: string, number: number): Promise<PullDetail>
  submitReview(project: string, number: number, review: PullReview): Promise<void>
  /** Merges on GitHub, the way the settings say, if `head` is still the newest commit. */
  mergePull(project: string, number: number, method: Settings['git']['mergeMethod'], head: string): Promise<void>
  /** Merges it once all its checks have passed, as long as nothing else is pushed; without `want` it no longer does. */
  mergeLater(project: string, number: number, want?: { method: Settings['git']['mergeMethod']; head: string }): Promise<void>
  /** Puts a suggested change into the files of a thread for the pull request, and returns that thread. */
  pullApply(project: string, number: number, id: string, at: number): Promise<string>
  /** Turns a draft into a pull request that is open for review. */
  pullReady(project: string, number: number): Promise<void>
  pullReply(project: string, number: number, id: string, text: string): Promise<void>
  pullEdit(project: string, number: number, title: string, body: string): Promise<void>
  /** What reviews by agents here found in it. */
  pullFindings(project: string, number: number): Promise<Finding[]>
  /** Starts a thread on a copy of the pull request, to review it or to fix a failed check. */
  pullThread(project: string, number: number, /** The number of a failed check, `all` of them, or `comments`. */ job?: string): Promise<{ id: string; /** For the message box, to be read and sent by the user. */ draft?: { text: string; files?: TextFile[] } }>
  /** Sites that this computer serves. */
  sites(): Promise<SiteState[]>
  guessSite(folder: string): Promise<SiteGuess>
  starterSite(name: string, which: number): Promise<{ folder: string; start: string }>
  createSite(folder: string, o: SiteChange): Promise<string>
  changeSite(id: string, change: SiteChange): Promise<void>
  siteVersion(id: string, note: string, publish: boolean): Promise<string>
  /** Without a version, it is taken down. */
  publishSite(id: string, version?: string): Promise<void>
  copySite(id: string, folder: string): Promise<string>
  removeSite(id: string): Promise<void>
  /** A picture of a companion, drawn by the model. */
  drawPet(wish: string): Promise<string>
  /** Pages and slides of the user. */
  pages(): Promise<PageMeta[]>
  readPage(id: string): Promise<{ meta: PageMeta; text: string }>
  createPage(kind: PageMeta['kind'], title: string, text: string): Promise<PageMeta>
  writePage(id: string, text: string): Promise<PageMeta>
  changePage(id: string, change: PageChange): Promise<void>
  removePage(id: string): Promise<void>
  /** When it was kept, the latest first. */
  pageVersions(id: string): Promise<number[]>
  pageVersion(id: string, at: number): Promise<string>
  addPagePicture(id: string, base64: string): Promise<string>
  pagePicture(id: string, name: string): Promise<string | undefined>
  askPage(o: PageAsk): Promise<string>
  stopPageAsk(): Promise<void>
  /** Assistants that stay. */
  dots(): Promise<Dot[]>
  createDot(name: string, look: DotLook): Promise<Dot>
  changeDot(id: string, change: DotChange): Promise<void>
  cancelWake(id: string, wake: string): Promise<void>
  removeDot(id: string): Promise<void>
  /** What scans of a project found. */
  security(project: string): Promise<SecurityState>
  securityStart(project: string, scan: ScanRequest): Promise<{ id: string }>
  securityChange(project: string, change: SecurityChange): Promise<void>
  /** Starts threads that look at findings again or fix them. */
  securityWork(project: string, ids: string[], what: 'check' | 'fix'): Promise<{ id: string }[]>
  securityExport(project: string, format: SecurityFormat): Promise<string>
  /** Opens an issue in the project's repository. */
  securityIssue(project: string, id: string): Promise<string>
  /** Runs a task that is not saved yet, once. */
  testTask(task: ScheduledTask): Promise<string>
  /** What the project's own `.agents/environment.json` suggests. */
  /** `repository` begins one in git there, unless the folder was there already. */
  makeFolder(folder: string, repository?: boolean): Promise<void>
  /** The lasting container of a project, or of the separate copy that a thread works in. */
  containerState(project: string, thread?: string): Promise<ContainerInfo & { /** An image or a file of the project that suits what is there. */ suggest?: string; /** Files of the project that describe a container, and what they ask for in vain. */ files?: { file: string; skips: string[]; problem?: string }[] }>
  /** The same address as it is reached from this computer, when a server in the container of the thread answers there. */
  containerUrl(id: string, url: string): Promise<string>
  /** `again` throws away what was installed. The files of the project stay in any case. */
  containerAct(project: string, act: 'start' | 'stop' | 'again' | 'remove', thread?: string): Promise<void>
  /** The SearXNG server that Zeroth runs for web searches. */
  searchState(): Promise<SearchServer>
  searchAct(act: 'start' | 'stop' | 'update' | 'remove'): Promise<void>
  projectEnvironment(project: string): Promise<(ProjectEnvironment & { actions?: { name: string; command: string }[] }) | undefined>
  /** Where a name in a file is defined or used, from a language server. */
  codeNavigate(id: string, action: 'definition' | 'references' | 'hover', file: string, line: number, column: number): Promise<{ file: string; line: number; text: string }[]>
  /** Shows the thread in the side bar of a connected editor. */
  showInEditor(id: string): Promise<void>
  /** Saves the conversation as Markdown where the user chooses. */
  exportThread(id: string, withOutput: boolean): Promise<void>
  statistics(): Promise<Statistics>
  /** What "Approve for me" decided in the last 30 days, and what you were asked. */
  judged(): Promise<Judged>
  storage(): Promise<StorageInfo>
  /** Puts a separate copy away; it stays in git. */
  parkCopy(id: string): Promise<void>
  /** Shows a file or folder of Zeroth itself. */
  showData(which: 'settings' | 'data' | 'copies' | 'logs' | 'extension', /** For its own settings file. */ project?: string): Promise<void>
  windowDo(what: 'fullscreen' | 'quit' | 'reload'): Promise<void>
  /** What helps to find out why something does not work, without keys, paths of the home folder or conversations. */
  diagnostics(): Promise<string>
  /** What the parts of Zeroth take of this computer now. */
  ownUse(): Promise<{ name: string; /** Percent of one processor core. */ cpu: number; /** Bytes. */ memory: number }[]>
  /** Records what makes Zeroth slow, until it is called with false. That returns the file. */
  trace(on: boolean): Promise<string | undefined>
  /** Prints a page to a PDF where the user says. */
  savePdf(html: string, name: string): Promise<void>
  licences(): Promise<string>
  checkUpdate(): Promise<UpdateInfo>
  /** The command by which the system updates Zeroth, when it does. */
  updatedBy(): Promise<string | undefined>
  /** Downloads the newer version and opens the package; the system installs it. */
  getUpdate(): Promise<void>
  /** Whether another version was installed since this one started. */
  installed(): Promise<InstalledInfo>
  /** Starts the app again: at once, when all threads are done, or after all not. */
  restart(when: 'now' | 'idle' | 'never'): Promise<void>
  /** Has the model describe how the user writes, from messages they sent. */
  describeWriting(): Promise<string>
  /** Node.js, Python and the like, as commands of the agent see them. */
  /** Fetches or deletes the packages of an extension that comes with Zeroth. */
  changeExtension(id: string, what: 'install' | 'remove'): Promise<void>
  modelsState(): Promise<ModelsState>
  modelAct(providerId: string, what: 'load' | 'unload' | 'remove', model: string): Promise<void>
  /** Unloads all models where the server allows it, and says how many. */
  freeModels(): Promise<number>
  findModels(providerId: string, words: string): Promise<OfferedFamily[]>
  modelSizes(providerId: string, family: string): Promise<OfferedModel[]>
  getModel(providerId: string, model: string, name: string): Promise<void>
  stopDownload(key: string): Promise<void>
  /** Address and key of a server that Zeroth started, for other programs. */
  serverAccess(providerId: string): Promise<{ url: string; key: string }>
  serverLog(providerId: string): Promise<string>
  changeLlama(what: LlamaVariant | 'back' | 'remove'): Promise<void>
  newestLlama(): Promise<string>
  /** Gives a model a short piece of agent work; `trial` events tell how it goes. */
  tryModel(ref: ModelRef): Promise<Trial>
  stopTrial(): Promise<void>
  androidState(): Promise<AndroidState>
  /** What would be fetched, and the licence to agree to. */
  androidOffer(): Promise<AndroidOffer>
  /** Fetches everything, after the user has agreed. */
  androidSetUp(): Promise<void>
  androidCancel(): Promise<void>
  androidStart(): Promise<void>
  androidStop(): Promise<void>
  /** Deletes the phone, also the version of Android it runs, or everything that was fetched. */
  androidRemove(what: 'phone' | 'system' | 'all'): Promise<void>
  /** Versions of Android that are here or can be fetched. */
  androidSystems(): Promise<AndroidSystem[]>
  /** Turns it on its side and back. */
  androidTurn(): Promise<void>
  androidWatch(on: boolean, sound: boolean): Promise<void>
  /** A terminal of a thread inside the phone. */
  androidTerminal(id: string): Promise<TerminalInfo>
  /** What the user does on the picture; x and y are shares of it. */
  androidDo(what: { touch: 'down' | 'move' | 'up' | 'cancel'; x: number; y: number } | { scroll: number; x: number; y: number } | { key: number } | { text: string }): Promise<void>
  /** What the user says into the microphone of the phone, one channel of 16 bits; nothing when they are done. */
  androidHear(sound?: Uint8Array, rate?: number): Promise<void>
  /** Installs an app from a file, or from one the user picks. */
  androidInstall(file?: string): Promise<string | undefined>
  /** Answers what `wants` asks: changes to a version that runs ARM apps and installs the app, or leaves it. */
  androidArm(yes: boolean): Promise<string | undefined>
  /** Copies a file, or one the user picks, into the downloads of the phone. */
  androidPut(file?: string): Promise<string | undefined>
  /** Saves what it shows. */
  androidShot(): Promise<ImageData>
  /** Looks for model servers on this computer. */
  /** What kind of model server answers at an address. */
  serverAt(address: string): Promise<FoundServer>
  /** Model servers on a computer reached over SSH: on its usual ports, or at one port. */
  serversOn(host: string, address: string): Promise<FoundServer[]>
  findServers(): Promise<FoundServer[]>
  helperTools(): Promise<HelperTool[]>
  /** Fetches Node.js and Python, or removes them again. */
  changeHelpers(what: 'install' | 'remove'): Promise<void>
  /** The next few times of a schedule. Fails when it cannot be read. */
  nextTimes(cron: string): Promise<number[]>
  taskTimes(): Promise<Record<string, number | undefined>>
  /** Starts a scheduled task now and returns its thread. */
  runTask(taskId: string): Promise<string>
  stop(id: string): Promise<void>
  /** Ends the step under way, so that messages which wait for its end are read now. */
  hurry(id: string): Promise<void>
  resolveApproval(id: string, decision: ApprovalDecision, note?: string): Promise<void>
  saveSettings(settings: Settings): Promise<void>
  listModels(providerId: string): Promise<ModelInfo[]>
  /** `folder` is one of the project's further folders. */
  /** For the line under the message box. */
  statusLine(id: string): Promise<StatusInfo>
  /** What fills the context of a thread. Asks nothing of the model. */
  contextUse(id: string): Promise<ContextUse>
  getChanges(id: string, scope: ReviewScope, base?: string, folder?: string, opts?: { /** Only this one. */ commit?: string; /** Leaves out changes of spaces alone. */ space?: boolean }): Promise<Changes>
  /** A picture as it was on one side of a diff; `blob` is the ID git gives it there. */
  pictureAt(id: string, file: string, blob: string, folder?: string): Promise<ImageData | undefined>
  /** Returns a sentence to show the user, if there is something to say. */
  gitAction(id: string, action: GitAction, folder?: string): Promise<string | undefined>
  threadFolders(id: string): Promise<string[]>
  /** Fails when the file no longer contains `before`. */
  saveFile(id: string, file: string, before: string, text: string): Promise<void>
  editLine(id: string, file: string, line: number, before: string, text: string, folder?: string): Promise<void>
  openInEditor(id: string, file: string, line?: number, folder?: string, /** One of `openers`. */ command?: string): Promise<void>
  /** Programs on this computer that can show a file. */
  openers(): Promise<{ name: string; command: string }[]>
  /** What agents of all threads made. */
  library(): Promise<MadeThing[]>
  /** When earlier states of a document that an agent wrote were made. */
  fileVersions(id: string, file: string): Promise<number[]>
  fileVersion(id: string, file: string, at: number): Promise<{ text?: string; data: string }>
  remoteInfo(): Promise<RemoteInfo>
  /** A link that lets one more device in. */
  pairDevice(): Promise<{ url: string; until: number; /** For the Android app, where it may come from anywhere. */ app?: string }>
  removeDevice(id: string): Promise<void>
  /** Names from the SSH configuration. */
  sshAliases(): Promise<string[]>
  connectHost(name: string): Promise<void>
  disconnectHost(name: string): Promise<void>
  /** Address of a page made by the agent, for a frame without any access. */
  showPage(html: string, hosts?: PageHosts): Promise<string>
  /** Open tabs of the user's own Chrome. */
  chromeTabs(): Promise<ChromeTab[]>
  /** Lends one of them to the agent of this thread, or opens a new one there. */
  chromeAttach(id: string, tab?: string): Promise<void>
  /** Why the agent cannot use the desktop here, if so. */
  computerProblem(): Promise<{ problem?: string; stopKey: boolean }>
  /** Text of a WAV recording. */
  /** `part` is a recording that goes on, which is not kept. */
  /** `unkept` is for private chats: the sound is not written to disk. */
  transcribe(wav: string, part?: boolean, unkept?: boolean): Promise<string>
  voiceTakes(): Promise<VoiceTake[]>
  /** The sound as WAV in Base64. */
  voiceSound(id: string): Promise<string>
  voiceRetry(id: string): Promise<string>
  voiceForget(id: string): Promise<void>
  /** Turns other programs down while the user speaks. */
  hush(quiet: boolean, /** Zeroth speaks in between. */ spoken?: boolean): Promise<void>
  browserShot(id: string): Promise<ImageData>
  /** A picture of a page that is being watched has arrived, see pageStream.ts. */
  browserSeen(as: string, n: number): Promise<void>
  recordings(id: string): Promise<Recording[]>
  recordingFrame(id: string, recording: string, n: number): Promise<string>
  /** Asks where to, and writes a file made in the window. */
  saveAs(name: string, base64: string): Promise<void>
  /** The link Zeroth was started with, once. */
  takeLink(): Promise<DeepLink | undefined>
  suggestCommitMessage(id: string): Promise<string>
  /** Title and text for a pull request, from the commits and changes of the branch. */
  suggestPullRequest(id: string): Promise<string>
  /** What other agents on this computer have that could be used here. */
  importable(): Promise<ImportItem[]>
  /** Takes over the items with these names. */
  importItems(ids: string[]): Promise<{ done: string[]; problems: string[] }>
  /** Reads a text out on the server for it. A sound file in Base64. */
  speak(text: string): Promise<string>
  /** Interface texts that the user's model wrote, by code; and the codes there are. */
  language(code: string): Promise<Record<string, string> | undefined>
  languages(): Promise<string[]>
  /** Has the default model translate the interface. Returns how many texts it has now. */
  makeLanguage(code: string, name: string): Promise<number>
  suggestions(id: string): Promise<Suggestion[]>
  /** Asks the model what the user might want to say next. */
  followUps(id: string): Promise<string[]>
  memories(): Promise<Memory[]>
  changeMemories(change: { add: { text: string; project?: string } } | { edit: { id: string; text: string } } | { remove: string } | { clear: true }): Promise<void>
  /** Makes notes from this thread now. Returns how many. */
  learnFrom(id: string): Promise<number>
  /** Shows a thread in a window of its own, or the main window again. */
  popOut(id: string): Promise<void>
  /** One part of the side panel in a window of its own. */
  popOutPane(id: string, kind: string, of?: string): Promise<void>
  /** The text that was selected when the keys for it were pressed, once. */
  takeSelected(): Promise<{ text: string; problem?: string } | undefined>
  quickChat(): Promise<void>
  showMain(id?: string): Promise<void>
  /** A picture of the window in front of Zeroth. It goes to the open thread, unless it is wanted here. */
  appshot(here?: boolean): Promise<ImageData | undefined>
  computerHistory(): Promise<{ entries: HistoryEntry[]; paused: boolean; problem?: string; days: Record<string, string> }>
  forgetHistory(which: ForgetHistory): Promise<void>
  historyPicture(id: number): Promise<ImageData | undefined>
  /** Has the model write down what the day was about. */
  sumUpDay(day: string): Promise<string>
  /** Stops the agent on the desktop until it is handed back. */
  desktopTake(id: string, on: boolean): Promise<void>
  pauseHistory(paused: boolean): Promise<void>
  /** For the small windows: stay above others, change size, or go away. */
  tinyWindow(change: { top?: boolean; height?: number; hide?: boolean }): Promise<void>
  /** Positions the thread's page over the pane, or hides every page when rect is omitted. */
  browserPlace(id: string, rect?: Rect): Promise<void>
  /** Shows the view for menus above the page, or hides it. */
  browserOver(rect?: Rect, focus?: boolean): Promise<void>
  browserNavigate(id: string, action: 'back' | 'forward' | 'reload' | { url: string; /** The user wrote it here, and goes on in the page. */ focus?: boolean }): Promise<void>
  /** Opens, selects or closes a tab, or takes the browser over from the agent and hands it back. */
  browserTabs(id: string, action: 'new' | 'take' | 'release' | 'reopen' | { select: number } | { close: number }): Promise<void>
  /** Lets the user click an element in the page, and describes it. */
  browserPage(id: string, action: PageAction): Promise<void>
  browserInfo(id: string): Promise<PageInfo>
  /** What stands on a page that is open there. */
  browserText(id: string, tab: number): Promise<string>
  /** Tries styles on a picked element; an empty value takes one back. */
  browserStyle(id: string, css: Record<string, string>): Promise<Record<string, string>>
  browserHistory(query: string, max?: number): Promise<BrowserVisit[]>
  browserForget(url: string): Promise<void>
  browserCookies(): Promise<{ site: string; count: number }[]>
  /** Sites with cookies in the user's own Chrome, and copying those of some. */
  chromeCookies(): Promise<{ site: string; count: number }[]>
  takeCookies(sites: string[]): Promise<number>
  /** Everywhere, or only where a thread is signed in. */
  browserClearSite(site: string, thread?: string): Promise<void>
  browserClear(what: ClearBrowserData): Promise<void>
  browserDownloads(): Promise<BrowserDownload[]>
  showDownload(id: string): Promise<void>
  savedLogins(): Promise<{ problem?: string; logins: SavedLogin[]; never: string[] }>
  showPassword(id: string): Promise<string>
  changeLogins(change: { add: { origin: string; username: string; password: string } } | { remove: string } | { allowAgain: string }): Promise<void>
  /** Lets the user choose a file that another browser exported. Returns how many passwords were in it. */
  importLogins(): Promise<number | undefined>
  /** Records what the user does in the pages of a thread. Ending it returns the steps. */
  browserTeach(id: string, on: boolean): Promise<string[]>
  /** Lets the user point at something or draw a box around it. */
  browserPick(id: string, on: boolean): Promise<{ url: string; path: string; text: string; image?: ImageData; area?: boolean } | undefined>
  browserBookmarks(): Promise<Bookmark[]>
  /** Adds an address or takes it away again, gives it another name, or reads the file another browser exported. */
  changeBookmarks(c: { toggle: string; title: string } | { rename: string; title: string } | 'import'): Promise<Bookmark[]>
  browserContacts(): Promise<Contact[]>
  saveContacts(list: Contact[]): Promise<void>
  browserExtensions(): Promise<BrowserExtension[]>
  /** Asks for a folder or a file. Returns the folder to put into the settings. */
  pickExtension(from: 'folder' | 'file'): Promise<string | undefined>
  passwordTools(): Promise<PasswordTool[]>
  /** Opens Bitwarden with its main password, or locks it. */
  unlockPasswords(secret?: string): Promise<void>
  browserCheck(id: string): Promise<string[]>
}

export interface Bridge {
  invoke(method: keyof Api, args: unknown[]): Promise<{ ok: true; value: unknown } | { ok: false; error: string }>
  /** Where a dropped or chosen file lies on this computer. */
  pathOf?(file: File): string
  onEvent(fn: (e: EngineEvent) => void): () => void
  /** The picture of the phone. Not an event, since it is large and only for this window. */
  onFrame?(fn: (f: AndroidFrame) => void): () => void
}
