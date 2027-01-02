# Changes

What is under "Next" goes out with the next version. `scripts/version.mjs` gives it its number.

## Next

## 0.0.7 (2027-01-02)

- **Security:** a paired device could change more about a thread than its interface offers, such as the folder it works in, and so reach files outside your projects. It took a request made by hand and the key of a paired device. Devices can now change only what the interface needs.
- Phones and tablets cope with bad connections: messages and answers to approvals wait for the network and go out once, never twice; a change of network is noticed within seconds; lost packets hold things up far less; long threads are sent packed; and downloads go on where they stopped. Part of this needs the new Android app.
- On phones and tablets you can now save pictures, diagrams and any file of a project, use interactive parts of an answer, switch between answers to a message, get suggestions, and search the files of your projects. Assistants and Pages are in the list there. Saving files in the Android app needs the app from this version.
- Saving a picture or diagram works again. It failed with "Failed to fetch".
- Phones and tablets can have a status line of their own: the button at its end chooses what it shows, and `/statusline` hides it or brings it back. Branch and changed files appear there too.
- On phones, `/usage` shows your statistics and `/settings` and `/theme` those of the device. Commands that only make sense at the computer, such as `/hooks`, are no longer offered there.
- A page that does not answer no longer holds up the agent for ever: scrolling, clicks and typing give up after 10 seconds. Stop also ends work that does not react to it.
- A thread shows that it is working while only its subagents are, also in the background. When a restart has to wait, it names what is still working.

## 0.0.6 (2027-01-02)

### Highlights

- **Android app:** reaches Zeroth on your computer from anywhere, to follow threads, write to the agent and answer it. Switch on "Reachable from anywhere" in Settings, Connections, and scan the code. It knows several computers and can notify you while it is closed. See docs/ANDROID.md.
- **Threads can ask each other:** name one with `@`, as in "ask @Login fix which port it uses". It works on the question, and its answer wakes the thread that asked. An agent that has the idea itself asks you first. After 10 messages without you, they stop and ask.
- **Private chats:** the arrow next to the pencil at Chats starts one. Nothing of it is written to disk, other threads cannot read it, and it is gone when Zeroth closes. It has no tools, or only the web if you choose so. This replaces temporary chats, which could still run commands and left traces such as unsent drafts, browser history and the work of subagents.

### Security

- A message that the agent of one thread wrote into another arrived as if you had written it, so "Approve for me" could take it for your permission. Such messages now name their sender and allow nothing.

### Phones

- Swipe right for the list of threads and left for the side panel, and pull menus down to close them. Menus come from below, buttons are large enough for a thumb, text is larger, and Enter makes a new line.
- Tablets, and phones on their side, show the list beside the thread. Before, threads did not open there at all. The list can be put away, and the side panel stands beside the thread where there is room.
- Phones, tablets and other browsers have a few settings of their own, below the list: text size, light or dark, whether Enter sends, and notifications.
- "Take a photo" in the + menu attaches one right away. It does not go into the gallery.
- Pages of the computer follow the finger and glide on, can be zoomed with two fingers, and holding selects text to copy. They are much quicker, and pages that the computer has not loaded yet open as well.
- Watching a page from a phone no longer makes it jump on the computer.
- `0th relay` helps phones reach your computer where routers allow no direct way.

### More

- An agent can leave a note in another thread that wakes nobody, or start a thread and get its result back. "Messages from other threads" in the menu of a thread allows them, asks you about each, or keeps them out. Settings has a switch for all.
- "No tools" in the permissions of a new chat: the model only talks.
- While the agent browses, pages no longer jump when it takes a picture of them, and what you type stays in the message instead of going into the page.
- Chats that only have the web show their globe in the sidebar again.
- `0th --version` prints the version.

## 0.0.5 (2027-01-01)

### Highlights

- Creating a project needs only a name: Zeroth makes a folder for it, in a place that Settings, General can change. Or add one or several folders that are there, and pick another computer in the same window. `Ctrl+O` goes straight to choosing a folder.
- A message you send while the agent works is read at once. It interrupts the model while it thinks or writes, and a command that is running goes on in the background, as a terminal. Settings, General can make messages wait for the end of the run, as before.
- OpenCode, Qwen Code, Goose, Gemini CLI and others that speak the Agent Client Protocol can work on a thread: add "Another agent" under Settings, Model providers, and choose it like a model. They work with their own tools and rights, and what they ask for is asked here.
- Recipes: a task with words like $TOPIC asks for them in a form before it starts. Write one under Settings, Plugins, and pass it on as a file.
- Model servers of another computer of yours can be reached over SSH, without opening them to the network (Settings, Model providers).
- A key of your choice takes the text selected in any program into the quick chat, to translate, explain, shorten or improve it (Settings, Quick chat and pets).
- A thread can follow its pull request: failed checks and new comments go to the agent, from people who may write to the repository. A setting archives threads whose pull request was merged.
- Every tab of the side panel can move into a window of its own, pages of the browser as well.

### Projects and threads

- A folder that Zeroth makes for a project is a git repository from the start, so what the agent changes can be reviewed and undone. Folders you add stay as they are.
- Removing a project can delete its folder too. It goes to the trash, after a list of what is saved nowhere else, such as commits that were never pushed. Folders that the system or another project needs are refused.
- The sidebar: sections of your own, from the menu of a thread. Recents also lists the threads of projects, which its menu can switch off. All projects fold at once, and Activity can show only some kinds of threads.
- The side panel: `Ctrl+W`, `Ctrl+Tab`, `Ctrl+Shift+T` and `Ctrl+1` to `9` act on its tabs while it has the keyboard. Tabs can be pinned, and you choose what a new tab offers. `Ctrl+Shift+B` steps through the layouts.
- New threads can start with one of your profiles, in general or for a project. A project can also have its own length of answers, and its settings file opens from the settings.
- A thread can keep going by itself until nothing is left to do, from the + menu or with /persistent.
- A new thread lets you choose the environment of the project, and its suggestions come from the files of the project.
- In the settings of a project, one of its further folders can become the main one. Threads that have begun stay where they are.
- "Answer again" keeps the earlier answers, and arrows go back and forth between them.
- Attachments that are too long for the model are kept whole, and the agent searches them.
- The + menu can mention a folder and draw a sketch, @ knows plugins, and sent messages show code and Markdown in colour.
- Scheduled tasks can be searched and filtered. Settings, Hooks lists those of plugins and projects. Import lets you choose which kinds stay in step, and the storage page tells threads and files apart.

### Permissions

- With "Approve for me", the model checks a website once per chat instead of before almost every step. Payments, passwords, uploads, downloads, sent forms and deletions are still looked at separately. Sites you allow or block yourself stay as they are.
- When "Approve for me" refuses a step, the agent hears why and may find a safer way. You are asked only if it needs that step after all.
- Settings, Permissions shows what you were asked in the last 30 days and why, so you can see what a rule would save you.
- "Approve for me" no longer checks commands that only look at something, such as `ps aux` or `ss -tln`. This makes the agent faster.
- When the agent asks for permission, `Enter` allows it once and `Esc` denies, as long as you are not writing a message. The buttons show the keys.
- When the agent wants to download from, upload to or use the tools of a website, the question can allow it for that site for good. Settings, Browser lists it.

### Changes and pull requests

- Changes: a list of the files beside them, "Uncommitted" shows staged and not staged together, the last turn also covers the further folders of a project, tests stay folded, and a folder without Git can become a repository.
- Pull requests: merge once all checks have passed, unless something else is pushed before, put a suggested change into the files, and see the threads about one. Viewed files stay marked until they change.
- The start of branch names in the settings also holds for branches that the agent makes.
- Findings of a review can be gone through one by one, and fixed or dismissed all at once.

### Models

- The thinking menu offers what the model knows, where the server tells, and can be set for each model.
- Presets put instructions and sampling under one name, to choose for a thread in the + menu.
- A llama-server that Zeroth starts can guess ahead, with a smaller model or from the text so far, and other programs can use its models.
- When getting models, you can sort them and leave out what does not fit this computer.

### Browser and search

- A project can have cookies and sign-ins of its own in the built-in browser, so that it can use other accounts than the rest: Settings, Projects, "Own browser data".
- The built-in browser asks before it leaves or closes a page that has something unsaved in it, such as a half-filled form.
- Browser extensions with a button open from the menu of the browser, and comments on a page can go without a picture.
- Web search can use the company Exa, which needs no setup. It is off unless you choose it, as your searches go there.

### Around the work

- Hooks also run before and after each request to the model and when you stop the work. They can ask an MCP server, run beside the work, and have another command on Windows.
- Settings, Configuration lists the language servers. Actions of a project have icons, and an AGENTS.override.md stands in for your own AGENTS.md.
- Help shows what the parts of Zeroth take of the processor and memory, records why it is slow, and leads to the documentation.
- The welcome page knows more kinds of work, and takes a first task in your own words.
- "Turn other programs down" works on Windows, macOS and in the quick chat too, and the volume comes back if Zeroth closes meanwhile.
- Recordings of what is slow open in ui.perfetto.dev, as the help now says.

### Settings and looks

- Changes you make in the settings file hold as soon as it is saved. Before, they were read at the next start, and often written over until then. The file is laid out in lines now.
- Streamer mode also covers mail addresses, network addresses and phone numbers in threads.
- Notifications: “Never” for finished runs no longer silences requests for approval and questions, which have switches of their own. With a sound chosen here, the system does not play its own on top.
- More shortcuts can be set, such as for planning first, deleting or copying a thread, a pull request, and actions four to nine.
- Enter can send single lines while several lines need `Ctrl+Enter`; the box for editing a message follows the same rule. While the agent works, `Ctrl+Enter` sends the other way than usual.
- The sizes of the interface and of code reach more places and go in half pixels. Light and dark can have their own fonts.
- Three more pets, and `/pet` brings back the one you had. Smart punctuation knows arrows and signs. Spoken languages are chosen from a list.
- The command palette can look in one project only, also without an open thread, and knows every model by name.
- On a Mac the menu bar has File and View.
- Shift with the mouse wheel scrolls five times faster, also in the terminal. Over wide code and other things that scroll sideways, it still does that.

### Fixed

- Allowing forms of a site in a thread was forgotten, so the next one asked again.
- With "Approve for me", the model could decide itself whether the agent may use a site in your own Chrome. That is always asked now.
- A removed project was back after a restart when its last thread was blank. Blank threads now go with their project, and Back does not lead to removed threads.
- Closing a page that was still loading showed "Object has been destroyed".
- In the built-in browser, the first page of a site could be laid out for the wrong width, mostly on slower computers.
- With full access switched off, projects set to it still started threads with it. Threads and projects that have it now go back to the default permissions.
- “Show the context in use” did nothing while the status line showed it, which it does from the start.
- The list of changed files showed a wrong folder for files at the top.

## 0.0.4 (2026-12-31)

- When an update is installed while Zeroth runs, it goes on as before and says so in the sidebar, with a button to restart. If threads are still working, it can wait for them.
- On Windows, the installer asks a running Zeroth to quit instead of ending it by force, so what you were typing is kept. It says first that agents at work will stop.
- Fixed: updating the package on Fedora and openSUSE removed the command `zeroth`. `0th` was not affected.
- Changed pictures show how they were and how they are, next to each other or one over the other with a slider. SVG files show their picture above the text.
- What fills the context: click how much of it is in use, or write `/context`. It shows how much goes to tools, instructions, answers, thinking, files, commands, web pages and pictures, and the largest single pieces. Its button condenses earlier messages.
- Fixed: after `/compact`, the thread showed only with the next message that something was condensed.
- Fixed: a newly made phone sometimes hung after its first start, and every tap or key took ten seconds.
- Fixed: while a dialog was open on the phone, clicks and taps landed too high, so its buttons and the bar at the bottom seemed dead. The same for places the agent pointed at in a picture.
- Fixed: in the overview of the open apps, the phone took no click or key for five seconds at a time, and now and then for much longer.
- The live picture of the phone runs at up to 60 fps, no longer 30. If you have changed any setting before, choose it under Settings, Android, Live picture.
- That picture comes straight from the emulator, no longer as compressed video: sharper, and with less work for the processor.
- 120 and 144 fps can be chosen for it, for fast screens and a phone drawn by the graphics card.
- Fixed: the companion on the desktop changes as soon as another one is chosen, and comes back with a click on it in the settings after it was closed.
- Buttons light up under the pointer everywhere. In the settings they did not react at all.
- Fixed: the shortcuts to quit, for full screen and for the size of the text did nothing in the settings.
- Fixed: in the settings, the empty space beside a name belonged to its switch or button, so a click there changed it.
- The icon in the tray has the "th" as well.
- Fixed: at the start, the companion took the keyboard away from the main window.
- Fixed: on Wayland, the quick chat sometimes only appeared when it was asked for a second time.
- Names of new threads end between two words, with dots, instead of in the middle of one.
- Lists of tasks in answers have boxes, done or open, and columns of tables are aligned as the model wrote them.
- Narrow windows: the buttons of the changes no longer lie on each other, side chats fit into the side panel, and in the settings a control that leaves no room for its description goes below it.
- The light look: the lists for `/` and `@` are as light as other menus, and the colours of terminals can be read. Terminals also follow when the look is changed.
- Buttons that are only a picture say what they do when the pointer rests on them.
- After the command palette, the help, the settings, a search or a new name, the keyboard is back in the message box. Before, it belonged to nothing, so typing did nothing and Escape did not leave the settings. Typing after a click into the list or the thread writes a message as well.
- A thread is still where you were reading when you come back to it, and an arrow leads to its end.
- Tables with many columns can be scrolled sideways, instead of breaking every word.
- The sidebar steps aside when the window gets narrow, and closes with a click beside it.
- Fixed: Escape in an open list of the settings closed the settings as well.
- What goes wrong in the library, scheduled tasks and other places is shown there. Before, it was written at the end of the thread behind them. It can be closed, and offers "Try again" only where there is something to try again.
- The numbers beside the choices of a question are keys now, as long as no message is being written.
- Opened steps show what a tool was asked to do as plain lines instead of JSON.
- The welcome keeps its buttons in sight in small windows, and "Back" is no longer where "Continue" just was.
- Every dialog closes with Escape, and Tab stays inside it. The one for moving a thread did not close when no other computer was connected.
- Settings: fields for numbers, ports and variables show what became of the text once you leave them. Before, anything stayed there as if it had been saved.
- Settings: what cannot be saved, such as a shortcut that is taken, is said in sight instead of at the top of a long page, and no longer keeps other changes from being saved.
- Settings: a fault on one page is shown on that page, and no longer empties the whole window.
- Settings: adding a list of plugins says that it is being fetched.
- "What's new" in the help shows this list. It was out of date.
- The storage page counts fetched programs on their own instead of as "Other".

## 0.0.3 (2026-12-29)

- "Approve for me" knows that the phone is a virtual one, and no longer stops at harmless steps there, such as looking at the page that is being tested. It still asks before mail, messages, purchases and the like.
- The agent finds pages of this computer on the phone at the first try: addresses on localhost lead there, also into the container of a project.
- The first page that the agent opens is drawn for the width it is shown in. Some pages kept the layout of a much wider window, with parts out of sight.
- Pictures of tall pages are sent a little smaller, as Qwen 4 clicked beside things in larger ones. Settings for a model can still change that.
- A thread no longer says "This work was interrupted" for the first seconds when the model server is slow to answer.
- While the model writes a file, the thread says which one. Before, it kept saying "Reading 99%" or "Thinking", for minutes with a long file.
- Long answers to a question of the agent stay inside their box in a narrow window.
- Threads use the whole context that your model server offers. Before, they stopped at 131,072 tokens unless you raised the limit. A limit of your own stays.
- A "Web only" chat for finding things out: it searches and reads the web in a browser without your sign-ins, and writes into a folder of its own. It has no commands, no other files, no plugins, no memories, and does not reach your computer or its network. Choose it under the permissions of a new chat, from the commands, or on the empty window.
- `@browser`, `@phone`, `@computer` and `@search` in a message say what the agent should use. One that is not set up yet leads to where that is done.
- Fixed: in the lists for `@` and `/`, the entry chosen with the arrow keys looked like all the others.
- Asked about the phone before there is one, the agent opens the panel to set it up, instead of looking for a device with `adb`.
- When the chosen version of Android is missing but another one is on the computer, the phone panel offers that one.
- Pictures of the phone, the browser and the desktop appear in the chat without the grey area that only the model needs.
- The agent can save what it sees as a picture file: the phone, a page in the browser, the desktop or one window.
- "Approve for me" no longer decides about commands that use the phone in Zeroth with `adb`, which would go around the apps you allowed: the agent is pointed to its phone tools, and then you are asked. It is also pointed there when `adb` would find no phone at all.
- Zeroth has an icon in the tray, and closing the window leaves it running there, so tasks and schedules go on. It says so the first time. Settings, General has a switch for it, and where the desktop shows no such icons, closing the window quits as before.
- QVAC frees the memory of its model after 15 minutes without a request, so that games and other programs can have it. Its settings have the time. The phone also rests while the window is hidden.
- An installed QVAC is renewed along with Zeroth.
- When a `llama-server` is started again with another model, Zeroth notices when you come back to its window or open the list of models, and shows the one that really answers.
- After an update, a chat that goes on is told that its notes about missing or broken tools may be outdated.
- When a command in the phone prints more than the agent can be shown, it is told how to get all of it.
- Fixed: copying a file from the phone without saying where it is brought the whole Download folder, and the chat said "Copied undefined".
- Fixed: in a narrow chat the buttons below the message box ran into each other while the agent worked.
- Fixed: the list for `@` closed by itself when it was opened right after starting a thread.
- Buttons next to a main button have the same round shape as that one.
- Fixed: a page such as Security or Sites, opened right after the start, closed by itself when the first chat was ready.
- Fixed: on scaled Linux screens the texts of buttons, tabs and the sidebar sat a little too high.

## 0.0.2 (2026-12-28)

- Without a model server, Zeroth now suggests QVAC: the welcome page installs it, names the models that fit your computer and fetches one. The Models page and the list of models offer it too.
- The first start is calmer: one column that stays in place, no step for bringing things along when there is nothing, and what is being fetched stays in view. The address of a server is entered right there, and Zeroth finds out what kind it is. The first chat goes on from there and takes the model once it has arrived.
- Models: servers that do not run are listed quietly at the end, and "Get models" offers QVAC when there is no server.
- Models with a small context are told of web search and the browser at once. The smallest ones used to say that they have none.
- During the first start nothing leads away from it: the sidebar and tabs come afterwards, and the Models page leads back.
- Fixed: the Android phone could be used a moment before its language, network and other options were set.
- Fixed: a model that was just fetched for QVAC was forgotten when a setting changed afterwards.
- QVAC no longer lists a small model before it is downloaded.
- Repositories for pacman, apt and dnf, so that Linux installs and updates Zeroth like everything else. Zeroth then no longer looks for new versions itself.

## 0.0.1 (2026-12-28)

The first version.

- Threads with an agent for models on your own computer: llama-server, Ollama, QVAC, and other servers with the OpenAI interface.
- Edits files, runs commands in a sandbox, plans, works towards a goal, and hands parts to other agents. What it may do is up to you.
- A built-in browser and an Android phone that the agent uses while you watch, and control of the desktop.
- Models: finding, trying, loading and downloading them, and a llama-server that Zeroth starts by itself.
- Changes, worktrees, reviews and pull requests; terminals; containers for projects; schedules; plugins, skills and MCP servers.
- Extensions for VS Code, JetBrains IDEs and Chrome, a command for the terminal, and use from your phone.
