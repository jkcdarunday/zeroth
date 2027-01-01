# Plugins and project programs

## In a project

| File | What it does |
|---|---|
| `.agents/skills/<name>/SKILL.md` | A skill. Text only, so it needs no trust |
| `.agents/agents/<name>.md` | A subagent role; `access: read-only` in its header limits it |
| `.agents/mcp_config.json` | MCP servers: `{"mcpServers": {"name": {"command": "…", "args": [], "env": {}}}}` or `{"url": "…", "headers": {}}` |
| `.agents/hooks.json` | `{"hooks": [{"event": "before_tool", "tools": "write_file\|edit_file", "command": "./check.sh"}]}` |

Zeroth shows the last two and asks before using them. It asks again when they, or scripts they name, change.

Events: `thread_start`, `user_message`, `before_tool`, `after_tool`, `approval`, `before_compact`, `subagent_start`,
`subagent_end`, `run_end`, `thread_end`, `after_compact`, `before_model`, `after_model`, `interrupt`. A hook gets JSON on standard input and may print
`{"decision": "allow" | "ask" | "deny", "reason": "…", "text": "…", "args": {}}`.
Further fields: `timeout` in seconds, `async` to run beside the work, `windows` for another command there, and `mcp`
(`{"server": "…", "tool": "…", "input": {}}`) to ask a tool of an MCP server instead of running a command.

## As a plugin

A folder with `plugin.json` (`name`, `version`, `description`) and any of `skills/`, `agents/`, `mcp_config.json`,
`hooks.json`. Install it under Settings > Plugins from a folder or an https git address. It starts switched off.

Plugins made for Codex or Claude Code work too, as far as they consist of skills, roles and MCP servers: Zeroth also reads
`.codex-plugin/plugin.json`, `.claude-plugin/plugin.json`, `.mcp.json` and `mcp.json`, and fills in `${CLAUDE_PLUGIN_ROOT}`,
`${CODEX_PLUGIN_ROOT}` and `${PLUGIN_ROOT}`. Their hooks are left out.

## A list of plugins

A folder or git repository with `marketplace.json`, `.agents/plugins/marketplace.json` or `.claude-plugin/marketplace.json`:

```json
{"name": "Team tools", "plugins": [
  {"name": "deploy", "description": "How we deploy", "category": "Work", "source": "./plugins/deploy"},
  {"name": "far", "source": {"source": "git-subdir", "url": "https://example.com/plugins.git", "path": "./far", "ref": "main"}}
]}
```

Add its address under Settings > Plugins > Find more. Sources can be `local`, `url`, `github` and `git-subdir`; not `npm`.

## A view for a tool

An MCP server can give a tool a page of its own (the MCP Apps extension): `_meta.ui.resourceUri` on the tool names a `ui://`
resource of type `text/html;profile=mcp-app`. The page has no network, except for hosts that the resource lists in
`_meta.ui.csp`. Its calls to tools ask the user like those of the agent.
