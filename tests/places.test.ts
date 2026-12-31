import { expect, it } from 'vitest'
import { folderFor, inFolder } from '../src/renderer/src/places'

it('makes a folder name of the name of a project', () => {
  expect(folderFor('Copenhagen Trip!', [])).toBe('copenhagen-trip')
  expect(folderFor('Été à Zürich', [])).toBe('été-à-zürich')
  expect(folderFor('../../etc/passwd', [])).toBe('etc-passwd')
  expect(folderFor('???', ['Project'])).toBe('project-2')
  expect(folderFor('Shop', ['shop', 'shop-2'])).toBe('shop-3')
  expect(folderFor('CON', [])).toBe('project-con')
})
it('joins paths of every system', () => {
  expect(inFolder('/home/me', 'Zeroth')).toBe('/home/me/Zeroth')
  expect(inFolder('C:\\Users\\Me', 'Zeroth')).toBe('C:\\Users\\Me\\Zeroth')
  expect(inFolder('C:\\', 'Zeroth')).toBe('C:\\Zeroth')
})
