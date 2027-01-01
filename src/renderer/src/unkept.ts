/** Private chats: nothing about them may go into what the window writes down. Filled before anything is written. */
const ids = new Set<string>()
export const noteUnkept = (threads: { id: string; temporary?: boolean }[]) => { for (const t of threads) if (t.temporary) ids.add(t.id) }
export const isUnkept = (id: string) => ids.has(id)
/** The same by thread, without private chats. */
export const keptOnly = <T>(all: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([id]) => !ids.has(id)))
