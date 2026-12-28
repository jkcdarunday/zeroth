# Security

Please report security problems [in private](https://github.com/jkcdarunday/zeroth/security/advisories/new), not as a public issue. Say what someone could do with it, and how to see it happen. Fixes go into the newest version; older ones get none.

These count, among others:

- A web page, a repository, a file, an MCP server or a plugin that gets the agent or the app to do something without the approval it needs.
- A command that leaves the sandbox on Linux or macOS, or reads files that are kept from it.
- Getting at saved passwords or keys, or using Zeroth over the network without being allowed to.

These are known limits: a model that does something foolish within what you allowed it, **Full access**, and the sandbox on Windows, which only holds back writing outside the project.
