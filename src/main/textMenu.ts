import { type BrowserWindow, Menu, type MenuItemConstructorOptions, clipboard, shell } from 'electron'

/** The right-click menu for text, links and pictures of the app itself. Menus of its own rows come first and keep this one away. */
export function offerMenu(window: BrowserWindow, words: { learn(word: string): void }) {
  window.webContents.on('context-menu', (_e, p) => {
    const web = /^https?:/.test(p.linkURL), can = p.editFlags
    const groups: MenuItemConstructorOptions[][] = [
      p.misspelledWord ? [...p.dictionarySuggestions.slice(0, 5).map((label) => ({ label, click: () => window.webContents.replaceMisspelling(label) })), { label: `Add "${p.misspelledWord}" to the dictionary`, click: () => words.learn(p.misspelledWord) }] : [],
      p.isEditable ? [{ label: 'Undo', role: 'undo', enabled: can.canUndo }, { label: 'Redo', role: 'redo', enabled: can.canRedo }] : [],
      p.isEditable ? [{ label: 'Cut', role: 'cut', enabled: can.canCut }, { label: 'Copy', role: 'copy', enabled: can.canCopy }, { label: 'Paste', role: 'paste', enabled: can.canPaste }, { label: 'Paste as plain text', role: 'pasteAndMatchStyle', enabled: can.canPaste }]
        : p.selectionText.trim() ? [{ label: 'Copy', role: 'copy' }] : [],
      web ? [{ label: 'Open the link in your own browser', click: () => void shell.openExternal(p.linkURL) }, { label: 'Copy the link', click: () => clipboard.writeText(p.linkURL) }] : [],
      p.mediaType === 'image' ? [{ label: 'Copy the picture', click: () => window.webContents.copyImageAt(p.x, p.y) }, { label: 'Save the picture as…', click: () => window.webContents.downloadURL(p.srcURL) }] : [],
      p.isEditable || p.selectionText.trim() ? [{ label: 'Select all', role: 'selectAll' }] : [],
    ]
    const items = groups.filter((g) => g.length).flatMap((g, i): MenuItemConstructorOptions[] => (i ? [{ type: 'separator' }, ...g] : g))
    if (items.length) Menu.buildFromTemplate(items).popup({ window })
  })
}
