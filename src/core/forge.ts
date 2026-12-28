import { gitlab, isGitlab } from './gitlab'
import { type Forge, github } from './pulls'

/** Where the repository of a project lives. */
export const forgeOf = async (project: string): Promise<Forge> => ((await isGitlab(project)) ? gitlab : github)
