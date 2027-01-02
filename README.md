<div align="center">

<img src="build/icon.svg" alt="" width="112">

# Zeroth

### A desktop agent for the models on your own computer

Zeroth gives a local model a project to work in, a browser, an Android phone and a terminal. You watch what it does, step in when you like, also from your phone, and decide what it may touch.

Works with **[QVAC](https://github.com/tetherto/qvac)**, **llama.cpp**, **Ollama** and any server with the OpenAI interface.

[Install](#install) · [First steps](#first-steps) · [What it does](#what-it-does) · [Safety](#safety) · [Docs](#docs) · [Build it](#build-it-yourself)

<img src="docs/media/agent.gif" alt="An agent writes a focus timer with a task list. It adds tasks and starts the timer in the built-in browser, then does the same on an Android phone" width="100%">

<sub>A real run with Qwen 4 (35B A3B) on llama.cpp, on one computer. It took 1 minute and 42 seconds. Waiting for the model is shown 10 times as fast, the rest at its real speed.</sub>

</div>

## Install

### Windows and macOS

Download it from **[Releases](https://github.com/jkcdarunday/zeroth/releases/latest)**.

| System | File | Then |
|---|---|---|
| **Windows** 10, 11 (x64) | `zeroth-…-setup.exe` | Windows warns about an unknown publisher: **More info → Run anyway** |
| **macOS** 12 or newer | `zeroth-…-arm64.dmg` for Apple silicon, `zeroth-….dmg` for Intel | Drag it to Applications. If macOS blocks it: **System Settings → Privacy & Security → Open Anyway** |

These two are not signed yet, hence the warnings.

### Android

Get `zeroth-android-….apk` from **[Releases](https://github.com/jkcdarunday/zeroth/releases/latest)**, for Android 10 or newer. It is [the way to your computer from your phone](#goes-with-you-on-your-phone), so Zeroth has to run there.

### Linux

Add the repository of Zeroth once, and new versions come with your normal system updates. Its packages are signed.

**Arch** (x64)

```sh
curl -fsSL https://jkcdarunday.github.io/zeroth/zeroth.asc | sudo pacman-key --add -
sudo pacman-key --lsign-key 9C9488E6367D1D9CF85E7F5B1FEE9201D06E0278
printf '\n[zeroth]\nServer = https://github.com/jkcdarunday/zeroth/releases/download/packages\n' | sudo tee -a /etc/pacman.conf
sudo pacman -Syu zeroth
```

**Debian, Ubuntu** (x64, ARM)

```sh
sudo curl -fsSLo /etc/apt/keyrings/zeroth.asc https://jkcdarunday.github.io/zeroth/zeroth.asc
echo 'deb [signed-by=/etc/apt/keyrings/zeroth.asc] https://github.com/jkcdarunday/zeroth/releases/download/packages /' | sudo tee /etc/apt/sources.list.d/zeroth.list
sudo apt update && sudo apt install zeroth
```

**Fedora** (x64, ARM)

```sh
sudo curl -fsSLo /etc/yum.repos.d/zeroth.repo https://jkcdarunday.github.io/zeroth/zeroth.repo
sudo dnf install zeroth
```

<details><summary><b>Without the repository</b>, or on another Linux</summary>

Download the file from **[Releases](https://github.com/jkcdarunday/zeroth/releases/latest)**. Names with `arm64` or `aarch64` are for ARM.

| System | File | Then |
|---|---|---|
| **Debian, Ubuntu** | `zeroth_….deb` | `sudo apt install ./zeroth_*.deb` |
| **Fedora** | `zeroth-….rpm` | `sudo dnf install ./zeroth-*.rpm` |
| **openSUSE** | `zeroth-….rpm` | `sudo zypper install --allow-unsigned-rpm ./zeroth-*.rpm` |
| **Arch** | `zeroth-….pacman` | `sudo pacman -U zeroth-*.pacman` |
| **Other Linux** | `zeroth-….AppImage` | `chmod +x` it and run it. Commands of the agent need `bubblewrap`, `socat` and `ripgrep` |

</details>

### Updates

Zeroth looks for new versions once a day and asks before it fetches one. If your system updates it already, turn that off in **Settings → General**. `SHA256SUMS` in each release lets you check a download.

## First steps

1. **Have a model.** With [QVAC](https://qvac.tether.io), models run inside Zeroth, without a server. The welcome page installs it (less than 1 GB) and suggests models that fit your computer; later you find both under **Models**.
   Zeroth also finds a running [llama-server](https://github.com/ggml-org/llama.cpp), [Ollama](https://ollama.com), LM Studio, vLLM or similar by itself. If you have none, it can fetch llama.cpp too.
2. **Create a project:** a name is enough, or add folders you have. Or just start a chat.
3. **Ask for something**, for example:
   - "Find out why the tests fail, and fix it."
   - "Make a page that converts recipes to grams, and try it in the browser."
   - "Compare three hosting offers and write what you find to `hosting.md`."

A model that is good at calling tools makes the biggest difference. **Try it out**, in the menu of a model on the Models page, tests yours for tool calls, edits, pictures and speed. Vision helps with the browser and the phone.

## What it does

### Uses a browser while you watch

The browser sits beside the chat, with a cursor that shows where the agent is. Take over at any time, sign in yourself, or mark a spot on the page and say what should change. It has tabs, zoom, passwords and developer tools, and a project can have sign-ins of its own.

### Goes with you on your phone

<img src="docs/media/app.png" alt="Zeroth on a phone: the list of threads, an agent asking whether it may push a branch, and a message that waits for the network" width="100%">

<sub>The threads in these pictures are made up.</sub>

Start threads, follow them, answer what the agent asks and get a notification when it needs you, with the **[Android app](docs/ANDROID.md)** for phones and tablets. The work and the models stay on your computer.

- **From anywhere, without a server or open ports:** the phone and your computer find each other by their keys over [HyperDHT](https://github.com/holepunchto/hyperdht) and connect directly through your routers, by hole punching. There is no account and no cloud in between, and everything is encrypted from end to end. Where a network allows no direct way, you can run [a relay](docs/ANDROID.md#when-no-connection-comes-about) of your own, which cannot read anything.
- **Made for bad reception:** what you send without a network waits and goes out once, and the app connects again by itself.
- **Most of Zeroth is there:** look at files and changes, save files to the phone, attach photos, watch the agent's browser.
- **You decide what a phone may do:** only paired devices get in, and editing files, terminals, the browser and Git are closed to them until you open them.

In the same network, any browser can do this too.

### Uses an Android phone of its own

<img src="docs/media/phone.gif" alt="An agent opens the settings of an Android phone and turns on dark theme" width="100%">

<sub>Also Qwen 4. Waiting for the model is shown 10 times as fast, the rest at its real speed.</sub>

A phone from Google's emulator, set up from the side panel, for you and the agent. It installs apps, taps, types and reads the screen. Before it uses an app for the first time it needs a yes, from you or from **Approve for me**. So far this has been tried on Linux.

### Works on your code

| | |
|---|---|
| **Steering** | Write while it works: it reads your message at once, and a running command goes on in the background |
| **Goals** | `/goal` keeps it working until something is true, such as "all tests pass" |
| **Changes** | See each change, comment on lines, undo parts, commit |
| **Pull requests** | Open, review and merge them on GitHub and GitLab. A thread can follow its own and fix failed checks |
| **Worktrees** | Several threads work on the same project without getting in each other's way |
| **Containers** | Give a project its own Docker or Podman container, also from its `devcontainer.json` |
| **Terminals** | Yours and the agent's, side by side |
| **Other computers** | Projects and model servers over SSH |
| **Other agents** | OpenCode, Qwen Code, Goose, Gemini CLI and others that speak the [Agent Client Protocol](https://agentclientprotocol.com) can take a thread |
| **Editors** | Extensions for VS Code and JetBrains IDEs, and one for Chrome |

### Made for local models

- **Little room is enough:** a short list of tools for small contexts, and long threads are summed up in time.
- **Forgiving edits:** wrong indentation, quotes or line endings from a small model do not break them, and a model that goes round in circles is stopped.
- **Quick answers:** what was said is never rewritten, so the server can reuse what it has read.
- **Models in one place:** see what is in memory, load, unload, download and tune each one. Zeroth can also run llama-server or your own build of Ollama.
- **Presets:** instructions and sampling under one name, to choose for a thread.
- **Long files:** what does not fit the model is kept whole, and the agent searches it.
- **Nothing sent elsewhere:** there is no account, and no usage data goes anywhere.

### And also

Recipes that ask for what they need before they start · a key that takes selected text from any program into a quick chat · parts of the window in windows of their own · plugins, skills and [MCP](https://modelcontextprotocol.io) servers · web search through your own SearXNG · control of the desktop · schedules · agents that hand work to each other · voice · notes and memories · a status line you design.

## Safety

- **On Linux and macOS** commands run in a sandbox (`bubblewrap`, Seatbelt): they can change the project and nothing else, and have no network, until you allow more.
- **On Windows** the sandbox is weaker and off until you turn it on. It only holds back writing outside the project, not reading or the network. Let it ask first there, or work in WSL.
- **Threads can ask each other.** Name one with `@`, and its answer comes back by itself.
- **Private chats** are never written to disk and have no tools, unless you allow them the web.
- **Web only** is a kind of chat for research. It has no commands and none of your files or sign-ins, so a page that tries to mislead the model finds nothing to take.
- **Approve for me** is on at first: what goes beyond the project is judged by your model in a request of its own, which sees only your words and the action. Without a clear yes, the agent looks for a safer way or you are asked. It never decides about `sudo`, `git push`, uploads or anything that names keys or passwords: only you do.
- Per thread you can also choose to only read, ask every time, ask for everything beyond the project, or full access. **Settings → General** sets what new threads start with, and a project can have its own.
- **Other agents** bring their own tools and rights. What they ask for is asked here, but the sandbox of Zeroth does not hold them.
- Web pages, repositories and MCP servers count as strangers. A project's hooks and servers run only after you trust it.

**No sandbox is perfect, and models make mistakes.** Keep your work in Git, and read what it asks before you allow it. Please report security problems [in private](https://github.com/jkcdarunday/zeroth/security/advisories/new).

## In a terminal

`0th` and `zeroth` are the same command. It comes with the Linux packages, the Windows installer and Homebrew. After installing the `.dmg`, add it once: `sudo ln -s /Applications/zeroth.app/Contents/Resources/bin/0th /usr/local/bin/`. The AppImage takes the same words.

```sh
0th run "make the tests pass" --goal     # work without a window
0th review main                          # review the changes since a branch
git diff | 0th run -p read-only -        # read the task from a pipe
0th --help
```

## Docs

- [The Android app](docs/ANDROID.md)
- [Extensions for other model servers](docs/EXTENSIONS.md)
- [Plugins](docs/PLUGINS.md)
- [Zeroth in CI](docs/CI.md)
- [Calling it from other programs](docs/PROGRAMS.md)
- [Making a release](docs/RELEASING.md)
- [What changed](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md) and [security](SECURITY.md)

## Build it yourself

You need Node 24, and on Linux also Python 3 and a C++ compiler.

```sh
npm ci && npx install-electron
npm run build && npx electron .     # run it
npm run check                       # types, tests, build
npx electron-builder --linux        # or --win, --mac, each on its own system
```

[Making a release](docs/RELEASING.md) names the helper programs that packages carry. [AGENTS.md](AGENTS.md) explains how the code is laid out, for people and agents.

## Licence

[Apache-2.0](LICENSE). What you contribute comes under the same licence. The name and logo of Zeroth are not part of it.
