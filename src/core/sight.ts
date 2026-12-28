import type { CoordinateSpace, ModelSettings } from '../shared/types'

/** How a model gets pictures that it points into: in what way it counts, and how large they are at most. */
export interface Sight { points: CoordinateSpace; width: number; height: number }
/** Higher ones make models mix up pixels and the grid: of 15 clicks 15 were right at 844, and 6 at 1280 (Qwen 4). */
export const USUAL = { width: 1280, height: 1000 }
/** In a square of this size pixels and the grid of 0 to 1000 are the same numbers, so it does not matter which one a model means. */
const SIDE = 1000
export interface Shown { /** The part with something in it. */ width: number; height: number; /** Edge of the square around it, if there is one. */ side?: number }

export const sightOf = (own: ModelSettings, usual: CoordinateSpace): Sight => ({ points: own.points ?? usual, width: own.pictureWidth ?? USUAL.width, height: own.pictureHeight ?? USUAL.height })
/** The size in which a picture is sent. It is never made larger. */
export function fit(width: number, height: number, s: Sight): Shown {
  const scale = Math.min(1, (s.points === 'square' ? SIDE : s.width) / width, (s.points === 'square' ? SIDE : s.height) / height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), ...(s.points === 'square' && { side: SIDE }) }
}
/** For the user, who is shown the picture without the frame. */
export const partOf = ({ width, height, side }: Shown) => (side && (width < side || height < side) ? { part: { width, height, side } } : {})
/** What the model is told along with the picture. The words were measured with Qwen 4. */
export const hint = (p: Shown, s: Sight) => (s.points === 'norm1000' ? 'x and y are normalized to 0-1000, from the top left.' : `The picture is ${p.side ?? p.width}x${p.side ?? p.height}; x and y are pixels of it.`)
/** Where a point of the model lies, as shares of what was shown. */
export function shareOf(x: number, y: number, p: Shown, s: Sight): { x: number; y: number } {
  const at = s.points === 'norm1000' ? { x: x / 1000, y: y / 1000 } : { x: x / p.width, y: y / p.height }
  if (!(at.x >= 0 && at.y >= 0 && at.x < 1 && at.y < 1)) throw new Error(`(${x}, ${y}) is outside ${p.side ? `what is shown, which ends at x ${p.width} and y ${p.height}` : 'the picture'}.`)
  return at
}
