/** Commands that the window carries out itself, without telling the model. */
export const LOCAL_COMMANDS: [string, string][] = [
  ['/new', 'Start another thread in this project'],
  ['/chat', 'Start a chat without a project'],
  ['/side ', 'Ask a side question that leaves no trace in the thread'],
  ['/fork', 'Go on from here in a copy of this thread'],
  ['/worktree', 'Move this thread to a separate copy of the project, or back'],
  ['/rename ', 'Give this thread another name'],
  ['/pin', 'Pin or unpin this thread'],
  ['/archive', 'Put this thread away'],
  ['/agent ', 'Work as one of your agents, by its name; without one, as usual again'],
  ['/board', 'What the agent and its subagents told each other'],
  ['/model ', 'Use another model, by a part of its name'],
  ['/reasoning ', 'How much the model thinks: for example low, high or off'],
  ['/status', 'Context in use, model, folder and permissions'],
  ['/statusline', 'Show or hide the line under the message box'],
  ['/window', 'Show this thread in a window of its own'],
  ['/memories', 'See the notes from earlier threads'],
  ['/memories now', 'Make notes from this thread now'],
  ['/memories off', 'Neither use nor make notes in this thread'],
  ['/memories use', 'Use notes in this thread, but make none from it'],
  ['/memories make', 'Make notes from this thread, but use none in it'],
  ['/memories on', 'Use and make notes in this thread again'],
  ['/quick', 'Show the quick chat'],
  ['/mcp', 'See the MCP servers'],
  ['/settings', 'Open the settings'],
  ['/copy', 'Copy the last answer'],
  ['/export', 'Save the conversation as Markdown'],
  ['/share', 'Save the conversation as a page to share, without keys'],
  ['/diff', 'Show the changes'],
  ['/files', 'Show the files'],
  ['/terminal', 'Open a terminal'],
  ['/browser ', 'Open the browser, or a page in it'],
  ['/ps', 'See what is running'],
  ['/stop', 'Stop the agent and what it started'],
  ['/clear', 'Start over in a new thread'],
  ['/recap', 'Sum up this thread without adding to it'],
  ['/persistent', 'This thread goes on by itself until nothing is left to do, or not'],
  ['/permissions ', 'What the agent may do without asking'],
  ['/cd ', 'Go on in another project'],
  ['/theme ', 'Dark, light or as the system'],
  ['/skills', 'See the skills'],
  ['/hooks', 'See the hooks'],
  ['/plugins', 'See the plugins'],
  ['/import', 'Bring over what you have in other tools'],
  ['/pet', 'Show or hide the pet'],
  ['/keys', 'See the shortcuts'],
  ['/usage', 'How much was used'],
]
/** What opens windows or settings of the computer, and is no use from a phone. Not offered there. */
const AT_COMPUTER = ['/memories', '/memories now', '/quick', '/window', '/mcp', '/statusline', '/skills', '/hooks', '/plugins', '/import', '/pet', '/keys', '/export', '/share']
export const fits = (command: string, remote: boolean) => !remote || !AT_COMPUTER.includes(command.trim())
const NAMES = new Set(LOCAL_COMMANDS.map(([c]) => c.trim().slice(1).split(' ')[0]))
export function localCommand(text: string): { name: string; rest: string } | undefined {
  const m = /^\/(\w+)(?:\s+([\s\S]*))?$/.exec(text.trim())
  return m && NAMES.has(m[1]!) ? { name: m[1]!, rest: m[2]?.trim() ?? '' } : undefined
}
