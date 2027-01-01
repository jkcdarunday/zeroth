# Provider extensions

Every model backend is an extension. The built-in ones (`src/extensions/*`) use the same public API as external
ones (`src/extension-api/index.ts`) and get no special access.

## Install one

1. Put its folder in the extensions folder shown in Settings (on Linux: `~/.config/zeroth/extensions/<name>/`).
2. Restart Zeroth, tick it under Settings > Extensions, save, and restart again.
3. Add a server of that type in Settings.

**Extensions run with your full user rights**, outside any sandbox. That is why they are listed but never executed
until you enable them.

## Write one

A folder with `zeroth.json` and an ES module. `examples/extensions/echo` is a complete one.

```json
{ "id": "my-runtime", "name": "My runtime", "version": "1.0.0", "apiVersion": 1, "main": "index.mjs" }
```

The module's default export is a `ProviderExtension`:

- `options`: the fields shown in Settings. The UI is generated from them, so a runtime can ask for a model path or a
  GPU layer count without UI changes.
- `create(options, host)`: returns `listModels()` and `chat(req, signal)`, optionally `queueKey`, `concurrency` and `dispose()`.
- `chat` yields events: `text`, `reasoning`, `tool_call` (complete calls only), `writing` (optional, while a call is still being written), `usage`, `finish`. `usage` can
  also carry `cachedTokens` and `outputPerSecond`, which the status line shows. `progress` says how
  much of the prompt has been read, before anything is written; with `what: 'loading'` or `'download'` it speaks of the model instead.
- `req.sampling` holds what the user has set for this model, such as `temperature`. Leave the rest to the runtime. `listModels` can
  report its usual values as `sampling`, and as `usualContext` what to use of a large context until the user decides.
- `recognize(address, ask)` (optional, beside `create`) says whether a server at an address on this computer is of this kind, so that
  Zeroth can offer it. `ask('/path')` sends a GET and gives `{ status, server, json }`. The option `baseUrl` is set to the address.
- `manage` (optional) puts the server on the Models page. `list` says what is stored and in memory; `load`, `unload`, `remove`, `find`,
  `sizes`, `download` and `log` are optional, and the page shows a button only for what is there. Leave out whatever would change
  a server that belongs to the user. `list` is asked every few seconds while the page is open, so it must be cheap and must not
  start anything heavy. What `find` offers can say what it is good for (`about`), carry `tags` to filter by, and be `suggested`. `remove` and `download` may return options to save, such as a new list of models.
- `agent(turn, hear, signal)` (optional) is for a program that is an agent itself. It gets what is new in the thread, works with its own tools, and
  tells through `hear` what it says and does; `turn.ask` puts its questions to the user. `src/extensions/agent` does this for the Agent Client Protocol.
- `host.reach(url)` gives the address to use for requests that an extension makes by itself: the server can be on another computer, reached over SSH.
- An option can be of type `choice`, carry a `note`, and be shown only `when` another option has a certain value.
- For runtimes that start programs or fetch files: `host.which`, `host.run` (ended when Zeroth ends, also after a crash),
  `host.fetchFile` (goes on where it stopped, checks the hash and the free space), `host.hub` (GGUF files on Hugging Face),
  `host.models` (a folder for them) and `host.contexts()` (what the user has set for each model).
- `host` offers `openaiChat`, `streamLines`, `getJson`, `parseArgs`, `thinkSplitter` and `newCallId`, so an
  extension needs no dependencies on Zeroth code.

What the core relies on:

- Stop promptly when `signal` aborts.
- Report `contextWindow` as what is actually usable, not what the model was trained with.
- Keep message order and content intact, so prompt caches keep working.
- Requests with the same `queueKey` never overlap, unless `concurrency` (default 1) says how many may run at once.
- An instance is reused until its settings change, then `dispose()` is called.

## QVAC

`extensions/qvac` is a full example of an external one. It runs models inside Zeroth through `@qvac/sdk`, without a server.

The welcome page and the Models page suggest it and install it (less than 1 GB), as does Settings, Model providers, "Provider
extensions". Get models for it on the Models page. In the settings of the server you can also write a file, an address or another name from
QVAC's list; several with commas. The first use of such a model downloads it. Models with `MULTIMODAL` in their name get their image part by themselves.

An extension that comes with Zeroth gets such a button when it has a folder in `extensions` with `zeroth.json` (`size` is shown
on the button, `needs` names packages that must be there afterwards, `systems` the computers it runs on, such as `linux-x64`) and a `package-lock.json`.
