import { expect, it } from 'vitest'
import { folderFor, inFolder } from '../src/renderer/src/places'

it('makes a folder name of the name of a project', () => {
  expect(folderFor('Copenhagen Trip!', [])).toBe('Copenhagen Trip!')
  expect(folderFor('Été à Zürich', [])).toBe('Été à Zürich')
  expect(folderFor('../../etc/passwd', [])).toBe('etc-passwd')
  expect(folderFor('???', ['Project'])).toBe('Project 2')
  expect(folderFor('Shop', ['shop', 'Shop 2'])).toBe('Shop 3')
  expect(folderFor(' Plan: a/b.  ', [])).toBe('Plan- a-b')
  expect(folderFor('CON', [])).toBe('Project CON')
})
it('joins paths of every system', () => {
  expect(inFolder('/home/me', 'Zeroth')).toBe('/home/me/Zeroth')
  expect(inFolder('C:\\Users\\Me', 'Zeroth')).toBe('C:\\Users\\Me\\Zeroth')
  expect(inFolder('C:\\', 'Zeroth')).toBe('C:\\Zeroth')
})
