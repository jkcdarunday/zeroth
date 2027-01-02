# AGENTS.md

Zeroth is an Electron + React + TypeScript desktop agent for local LLMs. **Keep this file current as part of every change**, and put
what users notice under "Next" in `CHANGELOG.md`.

@local/AGENTS.md

## Hard rules

- Do not modify anything outside this directory. Do not push or publish anything unless the user explicitly says so.
- Run installs, builds, tests and the app **in the Docker desktop**, never on the host.
- Python packages, if ever needed, go in a `.venv` here.

## Commands

```sh
docker compose up -d desktop llm-bridge     # desktop at http://127.0.0.1:47690/vnc.html?autoconnect=1&resize=scale
docker compose exec desktop npm install     # then, once: node node_modules/electron/install.js
docker compose exec desktop npm run check   # typecheck, tests, build
docker compose exec desktop npm run e2e     # UI tests with a scripted model, on their own display
docker compose exec desktop npm run package # Linux packages in release/; package:others for macOS and Windows, package:editor for the editor
scripts/e2e.sh [name…]                      # the same, or only some of them; SNAP=1 takes the pictures again
scripts/watch.sh [name [part]]              # opens a second screen at port 47691 and runs UI tests there, for a person to watch
docker compose exec desktop npm run texts    # collects the texts of the interface again, for translations
scripts/wine.sh setup | check | installer | remove  # runs the Windows build under Wine; makes the installer
scripts/windows.sh HOST check | update | remove # runs the Windows build on a real Windows over SSH; WSL=Ubuntu before it tries WSL too
scripts/mac.sh HOST helper | check | update | remove # builds the Mac helper on a Mac over SSH; runs the Mac build there
npm run manifests                           # Homebrew cask, winget, PKGBUILD and latest.json (updates) for release/
docker compose exec desktop sh scripts/jetbrains.sh # the plugin for JetBrains IDEs, after a build
node scripts/rename.mjs "New Name" --dry       # what giving the app another name would change; without --dry it does it
scripts/repos.sh FROM TO                    # repositories for pacman, apt and dnf from the packages of a release; needs the signing key
scripts/icons.sh                            # every size of the icon, after a change to build/icon.svg, icon-small.svg or icon-tray.svg
node scripts/version.mjs patch              # the version everywhere, see docs/RELEASING.md; `check` compares the files
scripts/demo.sh [agent] [phone]             # records the README's GIFs again, and with `app` the pictures of the phone app; with LIVE_LLAMA a real model does the work, as in those there now
scripts/android-helper.sh                   # the helper inside the Android phone; ANDROID_JAR and D8 name the tools
scripts/android-app.sh [x86_64]             # the Android app, for phones or the emulator; ANDROID_JAR and BUILD_TOOLS name the tools. ANDROID_APP=1 tries it with e2e/phone-app.test.ts, over the public network
scripts/wayland.sh sway | setup | kde | remove  # desktop control on Wayland, in hidden sessions
scripts/ui.sh start | stop | log            # run the built app in the desktop
scripts/ui.sh click X Y | type TEXT | key KEY | shot NAME | snap NAME
```

`shot` writes to `.artifacts/` (ignored). Ports: 47690 is noVNC with the desktop, 47691 the screen for tests; 8084 is a llama-server on the host, reached at the
same address inside the container.

## Layout

- `src/shared` types and the `Api` contract between UI and main; `version.ts` its version; `brand.ts` the name of the app: `NAME` for people, `ID` for folders and links
- `src/core` engine and tools; **must not import Electron**
  - `host.ts` everything but the window, shared by the app and `src/server`; `DESKTOP_METHODS` lists what needs a desktop
  - `remotes.ts`, `ssh.ts`, `wire.ts` projects on other machines; `remoteControl.ts` phones and browsers; `speech.ts` voice
  - `engine.ts` threads, run loop, approvals, goal, compaction
  - `providers/` extension registry and loader, per-server request queue; `hub.ts` (Hugging Face), `fetchFile.ts`, `program.ts` (programs we start)
  - `contextUse.ts` what fills the context, estimated and scaled to the server's count; a new part of the system prompt belongs in `offers` or `yours` of `prompt.ts` when it is one of those
  - `looks.ts` commands that only look, which "Approve for me" lets through unchecked; whatever can write, run a program or print a file stays out of it
  - What the model allowed for a thread (`judgedSites`) never counts as the user's own yes (`allowedOrigins`); `guard` in `browserTools.ts` looks again at what matters on such sites
  - `ideas.ts` suggestions for an empty thread; `Thread.main` is the folder a thread began in, which stays when a project gets another main folder (`setMainFolder`)
  - `Message.answers` are all answers to one message, `Message.kept` the folder in `attached` with files too long for it, removed by `tidy` once no thread has them
  - `circles.ts` stops models that repeat themselves; `findServers.ts` model servers on this computer; `trial.ts` tries a model out
  - `models.ts` the Models page, `llamaCpp.ts` fetches llama.cpp, `memory.ts` what the computer has
  - `tools/` workspace and agent tools, path checks, sandbox; `light.ts` short list for small contexts (a new tool belongs in a group there), `match.ts` tolerant edits, `named.ts` what `@browser` and the like mean, `savePicture.ts` pictures into files
  - `git.ts`, `worktrees.ts`, `rules.ts`, `reviewer.ts` (approve for me), `hooks.ts`
  - `move.ts` threads to another computer; `editorLink.ts` editors; `catalogue.ts` lists of plugins; `pdf.ts`; `windows.ts` finding programs there
  - `containers.ts` lasting containers of projects, with Podman or Docker; `containerPorts.ts` their servers on localhost; `devcontainer.ts` what files of the project say about them
  - `searx.ts` the search server that Zeroth runs in a container; `tools/web.ts` asks it
  - `webOnly.ts` chats that have only the web: the list of their tools, and which addresses are private
  - `netProxy.ts`, `hosts.ts`, `privateFiles.ts`: what commands may reach and see
  - `android/` the phone: `sdk.ts` finds or fetches it, `phone.ts` runs it, `screen.ts` and `tools.ts` for the agent, `control.ts` the control port of the emulator, over which `mouth.ts` is its microphone and `pictures.ts` its live picture, `around.ts` commands that would reach it with adb; `src/main/android.ts` and `Android.tsx` connect and show it
  - `sight.ts` sizes of pictures that a model points into, and the way back from its points; used by browser, desktop and phone
  - `memories.ts`, `recaps.ts`, `dots.ts` (assistants), `pages.ts`, `sites.ts`, `security.ts`, `channels.ts`, `importer.ts`, `lsp.ts`, `gitlab.ts` (`forge.ts` picks it or GitHub)
  - `vault.ts` (keys), `managed.ts` (administrator), `web.ts` (proxy, certificates), `access.ts` (what the sandbox opens), `otel.ts`
  - `skills.ts`, `agents.ts`, `mcp.ts`, `mcpAuth.ts`, `packs.ts` (plugins, trust), `pulls.ts` (GitHub through `gh`), `terminals.ts`, `scheduler.ts`, `prompt.ts`
- `src/extension-api` public contract for provider extensions, and the helpers handed to them
- `src/extensions` built-in providers, one folder each; may import only from `src/extension-api`
- `examples/extensions`, `docs/EXTENSIONS.md` for writing external ones
- `src/server` the same host without a desktop, bundled into one file and run on SSH machines
- `extensions/qvac` external provider, shipped without its SDK, which `core/providers/install.ts` fetches; after changing its version, renew `package-lock.json` and run
  `QVAC_MODULES=<its node_modules> npx vitest run tests/live-qvac.test.ts -t 'knows the models'`, which names what the suggestions, names and image parts miss
- `editor` extension for VS Code and its relatives, showing the pages of `src/renderer` through `editorBridge.ts`
- `jetbrains` the same pages in the IDEs of JetBrains, in Java; `browser-extension` the same in the side panel of Chrome
- `native` helpers: desktop and command runner with sandbox for Windows in C, built by `scripts/native.sh`; desktop for macOS in Objective-C, built on a Mac by `scripts/mac.sh`; `android/Helper.java` runs in the phone
- `src/main` window, IPC, `computer.ts` (desktop use; `desktopX11.ts`, `desktopKde.ts` with `dbus.ts`, `desktopSway.ts`, `desktopWindows.ts` and `desktopMac.ts` with `desktopHelper.ts`), browser (`browser.ts`, `browserTools.ts`, `pageScript.ts`; pages through `driver.ts` or `chrome.ts`), `recorder.ts`,
  `trayThere.ts` (whether closing the window may hide it), `extensions.ts`, `passwordTools.ts`, `computerHistory.ts`, `updates.ts` (looks for new versions), `installed.ts` (notices that one was installed meanwhile)
- `src/renderer/src/RunHere.tsx` leads from no server to a first model, QVAC first; `ModelParts.tsx` what it shares with the Models page
- `src/renderer/src/Button.tsx` every button with a text (`kind`, `icon`, `end`); `MenuButton` in `Menu.tsx` opens a menu and is built on it. Do not write `<button>` for these. A box takes its colour from `--fill`, which lights up under the pointer; what has no box needs a `:hover` of its own
- `src/renderer/src/focus.ts` gives the keyboard back: whatever opens over the rest calls `useGiveBack()`. Dialogs are an `Overlay` (in the settings a `Sheet`), which does that, closes with Escape and keeps Tab inside. `Empty.tsx` is what a place shows while there is nothing in it
- `src/renderer/src/fastScroll.ts` Shift with the wheel: sideways where something can, else five times faster
- `src/renderer/src/Sketch.tsx` draws into a message; `actionIcons.tsx` icons of project actions; `src/main/hush.ts` turns other programs down
- `src/renderer/src/NewProject.tsx` the window that makes a project; a project is still its main folder, `folderFor` in `places.ts` names a new one
- `src/core/mergeLater.ts` merges pull requests once all checks have passed; never leave that to GitHub or GitLab, which merge at once where no checks are demanded
- `android` the app for phones: a web view in Java that shows the interface served by `remoteControl.ts`, and `js/relay.mjs` in Bare, which fetches it over HyperDHT. Everything goes through one connection (`js/mux.mjs`, used by both sides): behind some routers HyperDHT manages only one attempt in 20 seconds. Both sides have to speak the same version of it. `Link.java` has the computers, each at an address of its own in 127.0.0.0/8 so that none sees the cookies of another; `Watch.java` notifies from `/events?only=news`; `phoneApp.ts` is how page and app talk, and `phone.css` has everything that differs under a thumb (from 761 px on, as on tablets, the list stays beside the thread, and from 1101 px the side panel too: `ROOMY` in `phoneApp.ts`, `shell.css`; `byTouch` asks for fingers, `onPhone` also for a narrow screen), `swipe.ts` the swipes, `here.ts` and `HereSettings.tsx` what a device has for itself. `src/core/relay.ts` is `0th relay`. The signing key is in `android/signing`, not in Git `src/core/anywhere.ts` is the side of the computer, and never waits for the network when Zeroth starts: keys it does not know get no connection, except while a pairing code is open, and a cookie counts only with the key it was given to
- `src/core/followPulls.ts` passes failed checks and comments of a pull request on to its thread, only from people who may write; archives what was merged
- `src/core/removal.ts` what would be gone with the folder of a project, and which folders must never go; `RemoveProject.tsx` asks. A folder only ever goes to the trash of the system, never deleted for good
- `ProviderConfig.via` names a computer for ssh on which a model server runs; `wayTo` in `core/ssh.ts` carries its requests, and its address holds there. Whatever compares addresses has to compare `via` too
- `src/renderer/src/Recipes.tsx` recipes: workflows with `fields`, which are asked for before they start
- `src/renderer/src/PaneWindow.tsx` a part of the side panel in a window of its own. Pages of the browser move there (`home` in `browserTabs.ts`), and only the window that has them may place them
- `src/extensions/agent` agents of others over the Agent Client Protocol, chosen like a model; `handOver` in `engine.ts` writes what they do into the thread, `told.ts` tells them what was said before. They have their own rights: never show such a thread as if our sandbox held for it. `OPENCODE=<program>` with `e2e/live-agent.test.ts` tries the real OpenCode
- Bad networks: `mux.mjs` pokes the other side while something is unanswered and gives up a silent link, soon after `moved` (`Link.java` hears of another network). `insist` in `webBridge.ts` asks again with the same `once`, and `once` in `remoteControl.ts` makes sure it is done only once: whatever asks again has to keep that. `tests/lossy.test.ts` really loses packets, with `tests/lossy/drop.c`
- `src/core/handedOut.ts` pages to show and files to save, which a paired device gives to the computer and gets back from `/handed/…`: a page in a phone has no address without an origin, and the Android app fetches files from there (`Saved.java`). Pages there are strangers, so the app refuses what they ask
- `src/main/selected.ts` what is selected in another program, for the quick chat
- `src/renderer/src/PictureChange.tsx` pictures in the changes, before and after; both sides are read from git by the IDs in the diff (`sidesOf`, `pictureAt`)
- `src/renderer/src/Boundary.tsx` keeps a fault in one part from emptying the window
- `src/renderer/src/Place.tsx` full pages next to the sidebar; use it for new places instead of a dialog
- `src/renderer` React UI; also served to phones, where `webBridge.ts` stands in for IPC and `isRemote` is true
- `tests` vitest; the engine is tested with a scripted fake provider
- `/tmp` of the Docker desktop is in memory and `tests/tidy.ts` empties what a run leaves there. Tests with `android` in their settings keep their files on the disk (`~/.cache/zeroth-tests`); run one phone at a time
- `e2e` drives the built app; `live-*` tests there and in `tests` need `LIVE_LLAMA=http://127.0.0.1:8084`, one at a time; those of web search need `LIVE_SEARCH=1`

## Things that break easily

- **Prompt prefix:** never put changing data in the system prompt or tool descriptions, and never edit old messages.
  A test in `tests/engine.test.ts` guards this.
- **History validity:** every tool call needs a tool result with its call ID, even after Stop or a crash (`closeOpenCalls`).
- **Zoom of pages** is set in `src/preload/page.ts`, before their first script. From the main process it comes too late. Whatever is in that file must stay out of sight of the pages.
- **`pageScript.ts`** is sent to pages as source text, so `pageAgent` cannot reference anything outside itself.
- **Extension API:** changing `src/extension-api/index.ts` incompatibly means raising `API_VERSION`.
- **Native page views float above the DOM.** Hide them while a dialog is open. Menus of the browser go into `OverPage`.
- **Repositories are untrusted:** call git only through `git.ts`, and take MCP servers and hooks
  only through `packs.ts`, which checks trust.
- **Servers of the user:** `manage` of a provider must not load, unload or stop anything on a llama-server that Zeroth did not start. What it starts goes through `host.run`.
- **Copies can be away:** call `engine.wake(id)` (in main: `place(id)`) before touching the files of a thread.
- **New `Api` methods** go in `host.ts` unless they need a desktop, and are closed to phones until listed in `remoteControl.ts`.
- **`src/core` also runs on SSH machines**, where node-pty and Electron do not exist.
- Commands of the agent need `authorizeCommand`, `sandboxArgv` and `commandEnv` together, with the same box. Stopping one in a container needs `endJob` as well.
- **Chats with only the web** (`t.webOnly`) get nothing of the user. Tools reach them only through the list in `webOnly.ts`; whatever else goes into a prompt or a tool of theirs (instructions, skills, files, sessions) has to look at `webOnly` too.
- **Private chats** (`t.temporary`) leave nothing on the disk, nor with channels or telemetry, and no other thread may read them. Whatever is written down about a thread has to look at `temporary`; in the window, go through `unkept.ts`. They are always `webOnly`, and `noTools` unless the user allowed the web. Their folders are in `privateFolders.ts`. `e2e/private.test.ts` searches the disk for what was said.
- **Words of other threads** (`Message.from`, `fromThread.ts`) are never the user's: they start no command or skill, and `autoReview` must not see them as permission. They go through `tellThread`, which wakes the other thread; `owes` and `waitsFor` bring the answer back at the end of its turn, or later while `stillWaits` says that it waits itself. Whatever ends a thread without a run (stop, archive, delete, rewind) has to call `answerThreads`, or the other waits for ever. `chatter` stops two agents that keep each other busy.
- **Sign-ins of the browser:** never `browserSession()` for the page of a thread; `profileOf` in `src/main/index.ts` says whose cookies it has. What clears or lists cookies goes over `signedIn()`.
- **Points in pictures:** send pictures only through `fit` and `hint` of `sight.ts`, and refuse points when what was shown has moved since.
- **Watching a page from a phone** (`FarBrowser.tsx`, its touches in `farFinger.ts`): `src/main/pageStream.ts` pushes pictures over `/page` of `remoteControl.ts`, never one request for each. A finger sends the whole way since the look began, each picture says how much of it it shows, and the phone moves the picture by the rest. It goes through `glance` in `browser.ts` and `awake` of the tabs, since a page may only be remembered. `capture` makes a page that is shown smaller jump on the screen for a moment, so never call it again and again.
- **The user may be typing while the agent browses:** pages have `focusOnNavigation: false`, and only what the user does in the browser gives them the keyboard. Pictures of a page are taken inside `unseen` (`browser.ts`), which lays a picture over it meanwhile (`cover.ts`). Only a page can lie over a page; an `ImageView` is drawn under it.
- **Android:** never use the usual adb server or a phone plugged in; go through `Phone`. Nothing of Google's SDK is shipped.
- **MCP views** (`McpApp.tsx`) are pages of strangers: whatever they ask for needs an approval or the user's own click.
- **The commands `0th` and `zeroth`** are the launchers in `build/cli`, shipped in `resources/bin`. Write `0th` in docs. Linux packages link them (`scripts/linux-links.mjs`), the Windows installer adds the folder to the PATH.
- **Saving settings:** through `api.saveSettings`, or `saveOwn` in `host.ts`, never straight through the store: the user may have changed the file in the meantime.
- **Leaving a page:** navigate through `driver.load`, `go` and `closeKindly`, so that a page with something unsaved can be asked for first and the way taken again (`leaving`).
- **A message while the agent works** fires `run.steer`: the model is cut off, `shell` hands its command to `Terminals.adopt`, calls not begun get a result that says so. A tool that waits long should end its waiting on `ctx.steered`, never what it waits for.
- **Updates while the app runs:** the running copy holds its old `app.asar` open, so Electron's `fs` never shows the new one; `original-fs` does. Start programs by `PROGRAM`, not by a path looked up later. The scripts of the packages are made by `scripts/linux-links.mjs`:
  rpm runs the removal script of the old version after the new one is installed. `ZEROTH_APP=<unpacked build> ZEROTH_NEXT=<another>` with `e2e/update.test.ts` tries a real one.
  The Windows installer asks a running app to quit (`--quit`) before it ends it by force, see `build/installer.nsh`. `update` of `scripts/windows.sh` and `scripts/mac.sh` tries it there.
- `electron-builder.yml`: every list of files needs `out/**`, or the whole project is packed.
- **The name of the app:** when it stands alone in quotes and people read it, use `NAME`; find the app's own folders with `ownFolder` (`core/folder.ts`). In sentences just write it: `rename.mjs` finds it.
- File writes must go through `authorizeWrite`; page actions must go through `authorize`.
- Web content is untrusted: keep it in the sandboxed browser session, http(s) only.

## Style

What is used in more than one place becomes a component. No pixel nudges: find the cause.
Small modules, few dependencies, comments only for reasons that are not obvious. Plain wording in the UI.
