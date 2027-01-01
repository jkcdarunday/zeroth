import type { Goal } from '../shared/types'

export type GoalCommand =
  | { type: 'set'; condition: string }
  | { type: 'edit'; condition: string }
  | { type: 'show' | 'clear' | 'pause' | 'resume' }

/** Parses "/goal ..." from the composer; undefined when the text is not a goal command. */
export function parseGoalCommand(text: string): GoalCommand | undefined {
  const m = /^\/goal(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!m) return undefined
  const rest = (m[1] ?? '').trim()
  if (!rest) return { type: 'show' }
  if (rest === 'clear' || rest === 'pause' || rest === 'resume') return { type: rest }
  const edit = /^edit(?:\s+([\s\S]+))?$/.exec(rest)
  if (edit) return edit[1] ? { type: 'edit', condition: edit[1].trim() } : { type: 'show' }
  return { type: 'set', condition: rest }
}

export const goalStartText = (goal: Goal) =>
  `Goal: ${goal.condition}\n\nWork on this until it is fully done, without stopping to ask unless you are truly blocked. When every part is done and you have checked it, call update_goal with your evidence.`

export const goalContinueText = (goal: Goal) =>
  `The goal is still open (continuation ${goal.turns} of ${goal.maxTurns}): ${goal.condition}\n\nCompare each part of the goal with what has actually been done and checked. Continue with the next unfinished part now. If everything is done, call update_goal with status "met" and evidence. If only the user can unblock you, call it with status "blocked".`

/** For the setting that keeps going without a goal. */
/** For a thread that keeps going without a goal or a plan. */
export const KEEP_GOING = 'Keep going. Compare what was asked with what is there now, check the work, and do what is missing or not right yet. If something needs time, use the tool "wait" and look again. If nothing is left, or only the user can help, say so in one sentence without using a tool.'

export const planContinueText = (open: string[]) =>
  `Your plan still has open steps:\n${open.map((s) => `- ${s}`).join('\n')}\n\nCarry on with the next one now. If a step is done or no longer needed, update the plan. If only the user can unblock you, say what you need and stop.`

export const goalAuditText = (goal: Goal) =>
  `Not accepted yet. Audit first: split the goal into its separate requirements, and for each one check the current state directly (read the file, run the test, look at the page) rather than relying on memory. Fix anything missing. Then call update_goal again with that evidence.\n\nGoal: ${goal.condition}`
