import { readFileSync } from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { expect, it, vi } from 'vitest'
import { Fault, calculator } from '../src/shared/formula'
import { officeText, readBook } from '../src/shared/office'
import { makeXlsx } from '../src/shared/ooxml'
import { readZip } from '../src/shared/zip'

vi.mock('../src/renderer/src/Timeline', () => ({ Markdown: () => null }))
const fixture = (n: string) => new Uint8Array(readFileSync(`e2e/fixtures/${n}`))

it('reads the words of documents, sheets and slides', async () => {
  const doc = await officeText('report.docx', fixture('report.docx'))
  expect(doc).toContain('# Findings\n\nThey hover in the wind & rain.\n\n- First point')
  expect(doc).toContain('| Species | Speed |\n| Kestrel | 39 |')
  expect(await officeText('x.xlsx', fixture('counts.xlsx'))).toBe('[Sheet Counts]\nDay\tSeen\tShare\n2026-03-14\t12\t25%\n2026-03-15\t30\t62.5%\n\t42 (=SUM(B2:B3))\n\nCounted from the tower\n\n[Sheet Notes]\nWindy')
  expect(await officeText('x.pptx', fixture('talk.pptx'))).toBe('[Slide 1]\nKestrels\nA short talk\n\n[Slide 2]\nWhat they eat\nVoles\nField voles above all\n[Notes]\nMention the owl')
  const [sheet] = await readBook(fixture('counts.xlsx'))
  expect(sheet!.rows[5]![0]).toMatchObject({ span: { rows: 1, cols: 3 } })
  expect(sheet!.rows[5]![1]).toMatchObject({ covered: true })
})
it('refuses what is no archive, and one that never ends', async () => {
  expect(() => readZip(new Uint8Array(100))).toThrow('not a zip')
  const packed = deflateRawSync(Buffer.alloc(200e6)), name = Buffer.from('a')
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(1, 26)
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(packed.length, 20); central.writeUInt16LE(1, 28)
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 10); end.writeUInt32LE(31 + packed.length, 16)
  await expect(readZip(new Uint8Array(Buffer.concat([local, name, packed, central, name, end]))).get('a')!()).rejects.toThrow('too large')
})
it('reads tables with quotes, and LaTeX without LaTeX', async () => {
  vi.stubGlobal('window', { zeroth: {}, addEventListener() {} })
  vi.stubGlobal('location', { protocol: 'file:' })
  const { parseCsv, texToMarkdown } = await import('../src/renderer/src/Preview')
  expect(parseCsv('a,"b ""c"", d"\r\n"two\nlines",\n')).toEqual([['a', 'b "c", d'], ['two\nlines', '']])
  const md = texToMarkdown('\\documentclass{article}\\title{T}\\begin{document}\\maketitle\n\\section{One} % no\nIt is \\textbf{so} $x_1$ at 5\\%.\n\\begin{itemize}\n\\item a\n\\item b\n\\end{itemize}\n\\begin{equation}\\label{e} E=mc^2\\end{equation}\\end{document}')
  expect(md).toContain('# T'); expect(md).toContain('## One'); expect(md).toContain('It is **so** $x_1$ at 5%.'); expect(md).toMatch(/\n- a ?\n- b/); expect(md).toContain('$$ E=mc^2$$')
  expect(md).not.toContain('no')
})
it('draws formulas but leaves prices alone', async () => {
  const { Marked } = await import('marked'), { math } = await import('../src/renderer/src/math'), md = new Marked({}, math)
  expect(md.parse('so $a^2$ and \\(b\\)')).toMatch(/<msup>[\s\S]*<mi>b<\/mi>/)
  expect(md.parse('It costs $5 or $10 today')).toBe('<p>It costs $5 or $10 today</p>\n')
  expect(md.parse('\\[\nx = 1\n\\]')).toContain('display="block"')
  expect(md.parse('`$a$`')).toBe('<p><code>$a$</code></p>\n')
})

it('works out formulas that a file has no results for, and leaves open what it does not know', async () => {
  const cells: (number | string | boolean | undefined)[][] = [['Kite', 2, 10, true], ['Owl', 3.5, 20], ['kite', 4, 30, 'x'], ['', undefined, 40]]
  const of = (...formulas: string[]) => {
    const get = calculator([{ name: 'Main', rows: [...cells.map((r) => r.map((value) => (value === undefined || value === '' ? undefined : { value }))), formulas.map((formula) => ({ formula }))] }, { name: 'My costs', rows: [[{ value: 7 }]] }])
    const all = formulas.map((_, i) => { const v = get(0, 4, i); return v instanceof Fault ? v.code : v })
    return all.length === 1 ? all[0] : all
  }
  const table: [string, unknown][] = [
    ['B1+B2*2', 9], ['-2^2', 4], ['2^3^2', 64], ['10%+1', 1.1], ['(1+2)*3', 9], ['"a"&B1&"b"', 'a2b'], ['1/0', '#DIV/0!'], ['A1+1', '#VALUE!'], ['"5"+1', 6], ['B4+1', 1], ['A1="KITE"', true], ['B1<>2', false], ['$B$1', 2], ["'My costs'!A1*2", 14], ['Nowhere!A1', '#REF!'],
    ['SUM(B1:B4)', 9.5], ['SUM(B:B)', '?'], ['SUM(B1:B2,5,C1)', 20.5], ['AVERAGE(B1:B4)', 9.5 / 3], ['MIN(B1:B4)', 2], ['MAX(C1:C4)', 40], ['COUNT(A1:D4)', 7], ['COUNTA(A1:A4)', 3], ['MEDIAN(C1:C4)', 25], ['AVERAGE(A1:A2)', '#DIV/0!'],
    ['IF(B1>1,"yes",1/0)', 'yes'], ['IF(B1>5,1)', false], ['IFERROR(1/0,"none")', 'none'], ['AND(B1=2,NOT(C1=2))', true], ['ROUND(2.345,2)', 2.35], ['ROUND(-2.5,0)', -3], ['ROUND(1.005,2)', 1.01], ['ROUNDUP(1234,-2)', 1300], ['MOD(-3,5)', 2], ['INT(-1.5)', -2],
    ['SUMIF(A1:A4,"kite",C1:C4)', 40], ['SUMIF(C1:C4,">15")', 90], ['COUNTIF(A1:A4,"*i*")', 2], ['COUNTIF(B1:B4,"<>2")', 3], ['SUMIFS(C1:C4,A1:A4,"kite",B1:B4,">3")', 30], ['COUNTIFS(A1:A4,"kite",B1:B4,2)', 1], ['SUMPRODUCT(B1:B3,C1:C3)', 210], ['VLOOKUP("owl",A1:C4,3,FALSE)', 20], ['VLOOKUP("emu",A1:C4,3,FALSE)', '#N/A'], ['INDEX(C1:C4,MATCH("Owl",A1:A4,0))', 20],
    ['YEAR(DATE(2026,12,27))', 2026], ['TEXTJOIN(", ",TRUE,A1:A4)', 'Kite, Owl, kite'], ['LEFT("keyboard",3)', 'key'], ['ROUND(PMT(0.05/12,360,200000),2)', -1073.64],
    ['LET(a,1,a)', undefined], ['VLOOKUP(1,A1:C4,2)', undefined], ['1+', undefined], ['A5', undefined], ['NOW()', undefined],
  ]
  for (const [f, want] of table) if (want !== '?') { const got = of(f); if (typeof want === 'number') expect(got, f).toBeCloseTo(want, 9); else expect(got, f).toBe(want) }
  expect(of('A1', 'B5+1', '5*2')).toEqual(['Kite', undefined, 10]); expect(of('C5*2', 'A5+1', '4')).toEqual([8, 9, 4])
  // A column that goes on from the row above, and one with rows left out.
  const long = calculator([{ name: 'a', rows: Array.from({ length: 2000 }, (_, i) => [{ value: 1 }, { formula: i ? `B${i}+A${i + 1}` : 'A1' }]) }])
  expect(long(0, 1999, 1)).toBe(2000)
  const cut = calculator([{ name: 'a', maxRow: 2, rows: [[{ value: 1 }, { formula: 'SUM(A1:A9)' }, { formula: 'SUM(A1:A2)' }]] }]); expect([cut(0, 0, 1), cut(0, 0, 2)]).toEqual([undefined, 1])

  // A file of our own has the results in it, also for other sheets, dates and percentages.
  const data = await makeXlsx([{ name: 'Budget', rows: [['Month', 'In', 'Out', 'Left'], ['Jan', 4200, 3100, '=B2-C2'], ['Total', '=SUM(B2:B2)', '=Rates!A1*100', '=IF(D2>0,"good","bad")'], ['', '=RATE(1,2,3)']] }, { name: 'Rates', rows: [['25%'], ['2026-01-31'], ['=A2+1']] }])
  const { readZip, zipText } = await import('../src/shared/zip'), one = await zipText(readZip(data), 'xl/worksheets/sheet1.xml')
  expect(one).toContain('<f>B2-C2</f><v>1100</v>'); expect(one).toContain('t="str"><f>IF(D2&gt;0,&quot;good&quot;,&quot;bad&quot;)</f><v>good</v>'); expect(one).toContain('<f>RATE(1,2,3)</f></c>')
  const [budget, rates] = await readBook(data)
  expect(budget!.rows[2]!.map((c) => c!.text)).toEqual(['Total', '4200', '25', 'good']); expect(rates!.rows[2]![0]!.text).toBe('46054')
})
