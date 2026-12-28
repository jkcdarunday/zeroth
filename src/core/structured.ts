/** Finds the JSON in an answer, for servers that do not hold the model to a schema. */
export function jsonIn(text: string): unknown {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)```/.exec(text)?.[1]
  for (const t of [text, fenced, text.slice(text.search(/[[{]/), Math.max(text.lastIndexOf('}'), text.lastIndexOf(']')) + 1)]) { if (!t) continue; try { return JSON.parse(t) } catch {} }
  throw new Error('no JSON was found in it')
}

/** The part of JSON Schema that matters for a result: types, required keys, items and enums. */
export function mismatch(value: unknown, schema: any, at = 'the result'): string | undefined {
  if (!schema || typeof schema !== 'object') return undefined
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' && Number.isInteger(value) ? 'integer' : typeof value
  const types = schema.type === undefined ? [] : [schema.type].flat()
  if (types.length && !types.includes(kind) && !(kind === 'integer' && types.includes('number'))) return `${at} must be ${types.join(' or ')}, not ${kind}`
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return `${at} must be one of ${JSON.stringify(schema.enum)}`
  if (kind === 'array') for (const [i, x] of (value as unknown[]).entries()) { const bad = mismatch(x, schema.items, `${at}[${i}]`); if (bad) return bad }
  if (kind === 'object') {
    const o = value as Record<string, unknown>
    for (const k of schema.required ?? []) if (!(k in o)) return `${at} lacks "${k}"`
    for (const [k, s] of Object.entries(schema.properties ?? {})) if (k in o) { const bad = mismatch(o[k], s, `${at}.${k}`); if (bad) return bad }
  }
  return undefined
}
