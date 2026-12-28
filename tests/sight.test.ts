import { expect, it } from 'vitest'
import { fit, hint, shareOf, sightOf } from '../src/core/sight'

it('sends pictures in a size that a model can point into', () => {
  const s = sightOf({}, 'pixel')
  expect(fit(1920, 1080, s)).toEqual({ width: 1280, height: 720 }); expect(fit(390, 844, s)).toEqual({ width: 390, height: 844 }); expect(fit(720, 1280, s)).toEqual({ width: 563, height: 1000 })
  expect(hint(fit(390, 844, s), s)).toContain('390x844'); expect(shareOf(195, 211, fit(390, 844, s), s)).toEqual({ x: .5, y: .25 })
  expect(fit(1920, 1080, sightOf({ pictureWidth: 960 }, 'pixel'))).toEqual({ width: 960, height: 540 })
})
it('puts them into a square, where both ways of counting are the same', () => {
  const s = sightOf({ points: 'square' }, 'pixel'), tall = fit(1080, 2400, s)
  expect(tall).toEqual({ width: 450, height: 1000, side: 1000 }); expect(hint(tall, s)).toContain('1000x1000'); expect(shareOf(225, 500, tall, s)).toEqual({ x: .5, y: .5 })
  expect(() => shareOf(700, 500, tall, s)).toThrow('ends at x 450 and y 1000'); expect(() => shareOf(Number.NaN, 5, tall, s)).toThrow()
  expect(sightOf({ points: 'norm1000' }, 'square').points).toBe('norm1000')
})
