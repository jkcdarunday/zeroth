import { Bug, Database, FlaskConical, Globe, Hammer, Package, Play, Rocket, Settings2, Sparkles, Terminal, Wrench } from 'lucide-react'

/** The icons to choose from for the actions of a project. */
export const ACTION_ICONS = {
  play: ['Run', Play], test: ['Test', FlaskConical], build: ['Build', Hammer], debug: ['Debug', Bug], deploy: ['Deploy', Rocket], package: ['Package', Package],
  web: ['Web', Globe], data: ['Data', Database], clean: ['Clean up', Sparkles], tool: ['Tool', Wrench], settings: ['Set up', Settings2], terminal: ['Terminal', Terminal],
} as const
export const actionIcon = (name?: string) => { const I = ACTION_ICONS[name as keyof typeof ACTION_ICONS]?.[1] ?? Play; return <I /> }
