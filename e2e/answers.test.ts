import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, launch, newThread, openPane, send, snap, startDisplay, stopDisplay, waitIdle } from './harness'
import { FakeModel } from './fake-model'

let a: App
let model: FakeModel
beforeAll(startDisplay)
afterAll(stopDisplay)
afterEach(async (t) => { if (t.task.result?.state === 'fail') await a.page.screenshot({ path: '.artifacts/fail-answers.png' }); await a?.close(); model.stop() })
const button = (name: string | RegExp, exact = true) => a.page.getByRole('button', { name, exact })

it('colours code, asks several questions, shows what was made, and goes back with the files', async () => {
  model = new FakeModel(); await model.start()
  const code = 'import math\n\n# area of a circle\ndef area(r: float) -> float:\n    """Square units."""\n    return math.pi * r ** 2\n'
  a = await launch(model.settings(), { 'area.py': code })
  const { page } = a
  await newThread(page)
  model.script = [
    [{ tool: 'ask_user', args: { question: 'Which shape?', options: ['Circle', 'Square'], more: [{ question: 'Which units?', options: ['cm', 'inch', 'px'], multiple: true }] } }],
    [{ tool: 'edit_file', args: { path: 'area.py', old_text: 'return math.pi * r ** 2', new_text: 'return math.tau * r ** 2 / 2' } }, { tool: 'write_file', args: { path: 'report.html', content: '<h1>Areas</h1><p>All of them.</p>' } }],
    `Done, see [the constant](https://docs.python.org/3/library/math.html).\n\n\`\`\`python\n${code}\`\`\`\n\n\`\`\`html view\n<canvas id="c" height="90"></canvas><button onclick="parent.postMessage({fill:'Use blue'},'*')">Blue</button><script src="zeroth-page://lib/chart.js"></script><script>new Chart(c,{type:'bar',data:{labels:['a','b'],datasets:[{label:'areas',data:[3,5]}]},options:{animation:false}})</script>\n\`\`\``,
  ]
  await send(page, 'areas please')
  await page.getByRole('radio', { name: 'Circle' }).click()
  await page.getByRole('checkbox', { name: 'cm' }).click(); await page.getByRole('checkbox', { name: 'px' }).click()
  snap('question-card')
  await button('Answer').click()
  await waitIdle(page)
  expect(JSON.stringify(model.requests.at(-1).messages)).toContain('cm, px')
  await page.locator('.markdown .hljs-keyword').first().waitFor()
  // The page that was made is shown beside the thread by itself.
  await page.locator('.pane iframe').waitFor()
  await page.getByText('1 source').waitFor()
  await page.frameLocator('.block.live iframe').getByRole('button', { name: 'Blue' }).click()
  await expect.poll(() => page.getByRole('textbox', { name: 'Message' }).inputValue()).toContain('Use blue')
  snap('answer-with-code')
  await button('area.py', false).first().click()
  await page.locator('.source .is-edit').waitFor()
  await button('File list').waitFor()
  snap('file-view')
  await button('Review').first().click()
  await page.locator('.line.add mark').first().waitFor()
  await button('Side by side').click()
  await page.locator('.split').first().waitFor()
  snap('changes-split')
  await button('Side by side').click()
  await page.locator('.user').hover()
  page.once('dialog', (d) => void d.accept())
  await button('Go back to before this message').click()
  await page.getByRole('menuitem', { name: 'Take back the messages and the files' }).click()
  await expect.poll(async () => readFile(path.join(a.workspace, 'area.py'), 'utf8')).toBe(code)
  await expect.poll(() => page.locator('.user').count()).toBe(0)
})

it('mentions threads and skills, runs own commands, keeps long text out of the way, and arranges waiting messages', async () => {
  model = new FakeModel(); await model.start()
  a = await launch(model.settings(), { 'src/one.ts': 'export const one = 1\n', '.agents/skills/greet/SKILL.md': '---\nname: greet\ndescription: Says hello\n---\nGreet $1 in the tone $TONE. All: $ARGUMENTS\n' })
  const { page } = a, box = page.getByRole('textbox', { name: 'Message' }), option = (name: string | RegExp) => page.locator('.offers').getByRole('option', { name })
  await newThread(page)
  model.script = ['The kettle is blue.']
  await send(page, 'about the kettle'); await waitIdle(page)
  await newThread(page)
  await box.pressSequentially('see @')
  await page.locator('.offers').getByRole('option', { name: 'src/', exact: true }).waitFor()
  snap('mention-menu')
  await box.pressSequentially('kettle')
  await option('about the kettle').click()
  await page.locator('.pill').getByText('Thread: about the kettle').waitFor()
  await box.pressSequentially('and $gre'); await option('greet').click()
  await box.pressSequentially('Ada TONE=warm')
  model.script = ['Hello Ada.']
  await box.press('Enter'); await page.getByText('Hello Ada.').waitFor(); await waitIdle(page)
  const sent = JSON.stringify(model.requests.at(-1).messages)
  expect(sent).toContain('The kettle is blue.'); expect(sent).toContain('Greet Ada in the tone warm. All: Ada TONE=warm')
  await box.fill('!echo own-$((40+2))'); await box.press('Enter')
  await page.locator('.note.ran').getByText('own-42').waitFor()
  model.script = [[{ tool: 'shell', args: { command: 'sleep 4' } }], 'one done', 'b done', 'a done']
  await send(page, 'go')
  expect(JSON.stringify((await expect.poll(() => model.requests.length).toBeGreaterThan(2), model.requests.at(-1)).messages)).toContain('own-42')
  for (const t of ['first wish', 'second wish']) { await box.fill(t); await box.press('Alt+Enter') }
  await page.locator('.queued').nth(1).getByRole('button', { name: 'Move up' }).click()
  await expect.poll(() => page.locator('.queued').first().textContent()).toContain('second wish')
  snap('queue-and-command')
  await page.getByText('a done').waitFor(); await waitIdle(page)
  // One to be read meanwhile stays in sight too, and can end the step that is in its way.
  model.script = [[{ tool: 'shell', args: { command: 'sleep 60' } }], 'still here']
  await send(page, 'take your time'); await page.getByText(/Running shell/).waitFor(); await box.fill('what takes so long?'); await box.press('Enter')
  await page.locator('.queued').getByText('After this step: what takes so long?').waitFor(); snap('waits-for-the-step')
  await page.locator('.queued').getByRole('button', { name: 'Read now' }).click(); await page.getByText('still here').waitFor({ timeout: 10_000 }); await page.locator('.queued').waitFor({ state: 'detached' }); await waitIdle(page)
  await box.press('ArrowUp'); await box.press('ArrowUp'); await box.press('ArrowUp'); await expect.poll(() => box.inputValue()).toBe('first wish')
  await box.press('ArrowUp'); for (let i = 0; i < 4; i++) await box.press('ArrowDown'); expect(await box.inputValue()).toBe('')
  await box.fill('- one'); await box.press('Shift+Enter'); expect(await box.inputValue()).toBe('- one\n- ')
  await box.fill('')
  await page.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', 'x\n'.repeat(80)); document.querySelector('.composer textarea')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) })
  await page.locator('.pill').getByText('Pasted text').waitFor()
  await button('Model').click()
  snap('model-menu')
})
