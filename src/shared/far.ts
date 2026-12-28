/** Projects on other computers are written ssh://name/folder, with a slash before the drive on Windows: ssh://name/C:\folder. */
export const farProject = (host: string, folder: string) => (/^[A-Za-z]:/.test(folder) ? `ssh://${host}/${folder.replaceAll('/', '\\')}` : `ssh://${host}${folder.startsWith('/') ? '' : '/'}${folder}`)
export function farParts(project: string): { host: string; folder: string } | undefined {
  const m = /^ssh:\/\/([^/]+)(\/.*)$/.exec(project)
  return m ? { host: m[1]!, folder: m[2]!.replace(/^\/(?=[A-Za-z]:([\\/]|$))/, '') } : undefined
}
