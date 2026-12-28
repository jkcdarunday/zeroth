import { expect, it } from 'vitest'
import { countLines } from '../src/shared/lines'

it('counts lines as a diff does', () => {
  expect(countLines('print("hi")\n', 'print("hello")\nprint("world")\n')).toEqual({ adds: 2, dels: 1 })
  expect(countLines('', 'a\nb\n')).toEqual({ adds: 2, dels: 0 })
  expect(countLines('a\nb\nc\nd\n', 'a\nx\nc\ny\nd\n')).toEqual({ adds: 2, dels: 1 })
  expect(countLines('a\n', 'a\n')).toEqual({ adds: 0, dels: 0 })
})
