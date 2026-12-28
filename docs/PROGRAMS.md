# Zeroth from a terminal and from programs

The installed program and the file `out/server/index.mjs` (with Node 22 or newer) take the same commands. `0th` and `zeroth` are the same program:

```sh
0th run "Fix the failing test"                       # the answer goes to standard output, progress to the error output
0th run -p read-only --schema result.json "…"        # JSON that follows a schema
0th run --continue "Now add a test for it"           # goes on with the last run in this folder
0th run --goal --timeout 60 "All tests pass"         # keeps working until an independent check agrees
0th review main                                      # findings on the changes since a branch
0th --help
```

Settings come from the app; `--settings` names another file and `--server http://host:port` a single model server, with its
key in `ZEROTH_API_KEY`. Runs are kept in `~/.zeroth/cli` (or `ZEROTH_CLI_DIR`). Nobody is there to answer, so whatever
would ask for approval is refused; choose with `--permissions` and with the command rules of the settings.

With `--json` every event is a line. The last one is `{"type":"result","threadId":…,"result":…,"findings":…,"usage":…}`.

## Calls: `0th serve`

One JSON object per line on standard input and output. Ready when `{"event":{"type":"ready"}}` arrives.

| Line | From | Meaning |
|---|---|---|
| `{"call":1,"method":"createThread","args":["/project"]}` | you | a call; numbers are yours to choose |
| `{"reply":1,"value":{…}}` or `{"reply":1,"error":"…"}` | Zeroth | its answer |
| `{"event":{"type":"delta",…}}` | Zeroth | something happened |

The methods are those of `Api` in `src/shared/api.ts` that need no window, the events `EngineEvent` in `src/shared/types.ts`.
The usual course:

```
{"call":1,"method":"createThread","args":["/project"]}
{"call":2,"method":"updateThread","args":["<id>",{"model":{"providerId":"llama","model":"<name>"},"approvalMode":"auto"}]}
{"call":3,"method":"send","args":["<id>","Fix the failing test"]}
      … events: message, delta, status, and approval when something needs a yes …
{"call":4,"method":"resolveApproval","args":["<approval id>","allow"]}
      … {"event":{"type":"status","threadId":"<id>","status":"idle"}}
{"call":5,"method":"getThread","args":["<id>"]}
```

`stop` ends a run, `send` during one steers it, `getChanges` returns the diff. Closing standard input ends the program.
