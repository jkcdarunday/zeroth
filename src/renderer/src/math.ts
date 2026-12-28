import katex from 'katex'
import type { MarkedExtension } from 'marked'

/** Formulas as MathML, which the browser draws itself. The source that comes along is taken out again. */
const draw = (tex: string, block: boolean) => katex.renderToString(tex, { output: 'mathml', displayMode: block, throwOnError: false, maxExpand: 200, trust: false })
  .replace(/<annotation[\s\S]*?<\/annotation>/g, '').replace(/<\/?semantics>/g, '')

export const math: MarkedExtension = {
  extensions: [
    {
      name: 'mathBlock', level: 'block', start: (s) => /\$\$|\\\[/.exec(s)?.index,
      tokenizer(src) { const m = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n|$)/.exec(src); return m ? { type: 'mathBlock', raw: m[0], text: (m[1] ?? m[2])!.trim() } : undefined },
      renderer: (t) => `<p class="math">${draw(t.text, true)}</p>`,
    },
    {
      // A dollar sign next to a space or before a digit is money.
      name: 'mathInline', level: 'inline', start: (s) => /\$|\\\(|\\\[/.exec(s)?.index,
      tokenizer(src) { const m = /^(?:\$\$([^$]+?)\$\$|\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\])/.exec(src); return m ? { type: 'mathInline', raw: m[0], text: (m[1] ?? m[2] ?? m[3] ?? m[4])!, block: !!(m[1] ?? m[4]) } : undefined },
      renderer: (t) => draw(t.text, t.block),
    },
  ],
}
