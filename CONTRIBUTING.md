# Contributing

Bug reports help the most: what you did, what you expected, what you saw, and which model and server you use.

For a larger change, open an issue first, so that nobody works for nothing. For a small one, just send a pull request.

1. `npm ci && npx install-electron`, with Node 24, and on Linux also Python 3 and a C++ compiler.
2. Make the change. [AGENTS.md](AGENTS.md) says how the code is laid out and what breaks easily; it is meant for people too.
3. `npm run check` runs types, tests and the build. `npm run e2e` drives the window with a scripted model, best on Linux in the container of `docker-compose.yml`.
4. Put what users notice under "Next" in [CHANGELOG.md](CHANGELOG.md).

Add a test where a mistake would hurt: approvals, the sandbox, history of threads, files of the user. Keep modules small, and dependencies few.

**Models and servers:** support for another one can live in an extension of its own, see [docs/EXTENSIONS.md](docs/EXTENSIONS.md).

**Translations** are not kept here: the user's own model makes them, in Settings → General. After changing texts of the interface, run `npm run texts`, which renews the list that it works from.

What you contribute comes under the [Apache License 2.0](LICENSE), like the rest. Code written with an AI is fine if you have read and tried it.
