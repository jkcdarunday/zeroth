import type { McpServer } from '../shared/types'

/** Well-known servers and lists, to add with one click. Nothing of them is fetched before that. */
export const SERVERS: { title: string; note: string; kind: string; server: Omit<McpServer, 'enabled'> }[] = [
  { title: 'Context7', kind: 'Developers', note: 'Current documentation of libraries', server: { name: 'context7', type: 'http', url: 'https://mcp.context7.com/mcp' } },
  { title: 'DeepWiki', kind: 'Developers', note: 'Questions about public GitHub repositories', server: { name: 'deepwiki', type: 'http', url: 'https://mcp.deepwiki.com/mcp' } },
  { title: 'Microsoft Learn', kind: 'Developers', note: 'Documentation of Microsoft', server: { name: 'microsoft-learn', type: 'http', url: 'https://learn.microsoft.com/api/mcp' } },
  { title: 'GitHub', kind: 'Developers', note: 'Issues, code and pull requests. Needs a token in the variable GITHUB_TOKEN', server: { name: 'github', type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ${GITHUB_TOKEN}' } } },
  { title: 'Sentry', kind: 'Developers', note: 'Errors of your programs', server: { name: 'sentry', type: 'http', url: 'https://mcp.sentry.dev/mcp' } },
  { title: 'Hugging Face', kind: 'Developers', note: 'Models, data and papers', server: { name: 'hugging-face', type: 'http', url: 'https://huggingface.co/mcp' } },
  { title: 'Playwright', kind: 'Developers', note: 'A browser of its own for tests. Runs with npx', server: { name: 'playwright', type: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'] } },
  { title: 'Linear', kind: 'Work', note: 'Issues and projects', server: { name: 'linear', type: 'http', url: 'https://mcp.linear.app/mcp' } },
  { title: 'Notion', kind: 'Work', note: 'Pages and databases', server: { name: 'notion', type: 'http', url: 'https://mcp.notion.com/mcp' } },
  { title: 'Stripe', kind: 'Work', note: 'Payments and customers', server: { name: 'stripe', type: 'http', url: 'https://mcp.stripe.com' } },
  { title: 'Figma', kind: 'Work', note: 'Designs that are open in the Figma program on this computer', server: { name: 'figma', type: 'http', url: 'http://127.0.0.1:3845/mcp' } },
  { title: 'Memory', kind: 'Work', note: 'A small graph of facts, kept in a file. Runs with npx', server: { name: 'memory', type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] } },
]
export const LISTS: { title: string; note: string; source: string }[] = [
  { title: 'Codex plugins', note: 'Plugins published by OpenAI', source: 'https://github.com/openai/plugins.git' },
  { title: 'Codex skills', note: 'Skills published by OpenAI', source: 'https://github.com/openai/skills.git' },
  { title: 'Claude Code plugins', note: 'Plugins published by Anthropic', source: 'https://github.com/anthropics/claude-plugins-official.git' },
  { title: 'Claude skills', note: 'Skills published by Anthropic', source: 'https://github.com/anthropics/skills.git' },
]
