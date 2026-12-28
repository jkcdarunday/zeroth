import type { Editor } from '@tiptap/core'
import Highlight from '@tiptap/extension-highlight'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import { Markdown } from '@tiptap/markdown'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import StarterKit from '@tiptap/starter-kit'
import { Bold, Code, Highlighter, Italic, Link, Sparkles, Strikethrough } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import { known, withoutPictures } from './pagePictures'

const BLOCKS: [string, string, (e: Editor) => void][] = [
  ['Text', 'paragraph', (e) => e.chain().focus().setParagraph().run()],
  ['Title', 'heading h1 #', (e) => e.chain().focus().setHeading({ level: 1 }).run()],
  ['Heading', 'heading h2 ##', (e) => e.chain().focus().setHeading({ level: 2 }).run()],
  ['Small heading', 'heading h3 ###', (e) => e.chain().focus().setHeading({ level: 3 }).run()],
  ['List', 'bullet points -', (e) => e.chain().focus().toggleBulletList().run()],
  ['Numbered list', 'ordered 1.', (e) => e.chain().focus().toggleOrderedList().run()],
  ['To-do list', 'tasks check boxes', (e) => e.chain().focus().toggleTaskList().run()],
  ['Table', 'grid rows columns', (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()],
  ['Quote', 'blockquote >', (e) => e.chain().focus().toggleBlockquote().run()],
  ['Code', 'code block ```', (e) => e.chain().focus().toggleCodeBlock().run()],
  ['Line', 'rule divider ---', (e) => e.chain().focus().setHorizontalRule().run()],
]

/** Text to write in, which is Markdown when it is kept. `value` is read only when `version` changes. */
export function PageEditor({ pageId, value, version, slide, onChange, onAsk, onError }: {
  pageId: string; value: string; version: number | string; slide?: boolean; onChange(text: string): void
  /** Resolves to what should stand in place of the part, or to nothing when the user gave up. */
  onAsk(o: { part?: string; around: string; wish: string }): Promise<string | undefined>
  onError(e: unknown): void
}) {
  const last = useRef(value), change = useRef(onChange)
  change.current = onChange
  const [slash, setSlash] = useState<{ x: number; y: number; query: string; at: number }>(), [asking, setAsking] = useState<{ from: number; to: number; x: number; y: number }>(), [wish, setWish] = useState(''), [offer, setOffer] = useState<{ from: number; to: number; text?: string; wish: string }>()
  const slashNow = useRef(slash), run = useRef<(e: Editor, i: number) => void>(() => {})
  slashNow.current = slash
  const hits = slash ? [...BLOCKS, ['Ask for text', 'ai write generate model', (e: Editor) => openAsk(e)] as (typeof BLOCKS)[number]].filter(([a, b]) => `${a} ${b}`.toLowerCase().includes(slash.query)) : []
  run.current = (e, i) => {
    const hit = hits[i]
    if (!hit) return
    const { $from } = e.state.selection
    e.chain().focus().deleteRange({ from: $from.start(), to: $from.pos }).run()
    setSlash(undefined)
    hit[2](e)
  }
  const openAsk = (e: Editor) => { const { from, to } = e.state.selection, c = e.view.coordsAtPos(to); setWish(''); setAsking({ from, to, x: c.left, y: c.bottom }) }
  const addFiles = (e: Editor, files: File[]) => { for (const f of files) void (async () => {
    const data = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(r.error); r.readAsDataURL(f) })
    known.set(data, await api.addPagePicture(pageId, data.split(',')[1]!))
    e.chain().focus().setImage({ src: data, alt: f.name.replace(/\.\w+$/, '') }).run()
  })().catch(onError) }
  const holder = useRef<Editor>(undefined)
  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false } }), Highlight, Image.configure({ allowBase64: true }), TaskList, TaskItem.configure({ nested: true }), TableKit.configure({ table: { resizable: false } }), Markdown,
      Placeholder.configure({ placeholder: ({ node }) => (node.type.name === 'heading' ? 'Heading' : 'Write, or type / for more') })],
    content: value, contentType: 'markdown',
    editorProps: {
      attributes: { class: `page-text${slide ? ' for-slide' : ''}`, 'aria-label': slide ? 'Text of the slide' : 'Text of the page', translate: 'no' },
      handleKeyDown: (_, k) => {
        const s = slashNow.current, e = holder.current
        if (!e) return false
        if ((k.ctrlKey || k.metaKey) && k.key.toLowerCase() === 'j') { openAsk(e); return true }
        if (!s) return false
        if (k.key === 'Escape') { setSlash(undefined); k.stopPropagation(); return true }
        if (k.key === 'ArrowDown' || k.key === 'ArrowUp') { setSlash({ ...s, at: Math.max(0, s.at + (k.key === 'ArrowDown' ? 1 : -1)) }); return true }
        if (k.key === 'Enter') { run.current(e, s.at); return true }
        return false
      },
      handlePaste: (_, p) => { const files = [...(p.clipboardData?.files ?? [])].filter((f) => /^image\/(png|jpeg)$/.test(f.type)); if (files.length) addFiles(holder.current!, files); return files.length > 0 },
      handleDrop: (_, d) => { const files = [...((d as DragEvent).dataTransfer?.files ?? [])].filter((f) => /^image\/(png|jpeg)$/.test(f.type)); if (files.length) { d.preventDefault(); addFiles(holder.current!, files) } return files.length > 0 },
    },
    onUpdate: ({ editor: e }) => {
      const text = withoutPictures(e.getMarkdown()).replace(/&nbsp;/g, ' ').trimEnd() + '\n'
      last.current = text
      change.current(text)
    },
    onTransaction: ({ editor: e }) => {
      const { $from, empty } = e.state.selection, typed = $from.parent.type.name === 'paragraph' && empty ? /^\/([\w ]{0,20})$/.exec($from.parent.textBetween(0, $from.parentOffset)) : null
      if (!typed || !e.isFocused) return setSlash(undefined)
      const c = e.view.coordsAtPos($from.pos)
      setSlash((s) => ({ x: c.left, y: c.bottom, query: typed[1]!.toLowerCase(), at: s?.query === typed[1]!.toLowerCase() ? s.at : 0 }))
    },
  }, [pageId])
  holder.current = editor ?? undefined
  useEffect(() => { if (editor && value !== last.current) { last.current = value; editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false }) } }, [version, editor])
  const on = useEditorState({ editor, selector: ({ editor: e }) => ({ bold: e?.isActive('bold'), italic: e?.isActive('italic'), strike: e?.isActive('strike'), code: e?.isActive('code'), highlight: e?.isActive('highlight'), link: e?.isActive('link'), table: e?.isActive('table') }) })
  if (!editor) return null
  const cut = (from: number, to: number) => withoutPictures(editor.markdown!.serialize(editor.state.doc.cut(from, to).toJSON())).trim()
  const ask = async (from: number, to: number, words: string) => {
    setAsking(undefined)
    setOffer({ from, to, wish: words })
    try {
      const text = await onAsk({ part: from === to ? undefined : cut(from, to), around: withoutPictures(editor.getMarkdown()), wish: words })
      setOffer(text === undefined ? undefined : { from, to, wish: words, text })
    } catch (e) { setOffer(undefined); onError(e) }
  }
  const put = (from: number, to: number, text: string) => editor.chain().focus().insertContentAt({ from, to }, text, { contentType: 'markdown' }).run()
  const quick = (words: string) => { const { from, to } = editor.state.selection; void ask(from, to, words) }
  const mark = (label: string, active: boolean | undefined, icon: React.ReactNode, act: () => void) => <button type="button" className="icon" aria-label={label} title={label} aria-pressed={!!active} onMouseDown={(e) => e.preventDefault()} onClick={act}>{icon}</button>
  const c = () => editor.chain().focus()
  return <div className="page-editor">
    <BubbleMenu editor={editor} className="bubble" shouldShow={({ editor: e, from, to }) => from !== to && !e.isActive('image') && !e.isActive('codeBlock')}>
      {mark('Bold', on?.bold, <Bold />, () => c().toggleBold().run())}{mark('Italic', on?.italic, <Italic />, () => c().toggleItalic().run())}{mark('Crossed out', on?.strike, <Strikethrough />, () => c().toggleStrike().run())}{mark('Code', on?.code, <Code />, () => c().toggleCode().run())}{mark('Highlight', on?.highlight, <Highlighter />, () => c().toggleHighlight().run())}
      {mark('Link', on?.link, <Link />, () => { if (on?.link) return void c().unsetLink().run(); const { from, to } = editor.state.selection; setWish('https://'); setAsking({ from, to, x: -1, y: 0 }) })}
      <MenuButton icon={<Sparkles />} className="quiet-button" label="Change with the model" items={() => [{ label: 'Say it better', run: () => quick('Improve the wording. Keep the meaning and about the length.') }, { label: 'Shorter', run: () => quick('Make it clearly shorter.') }, { label: 'Longer', run: () => quick('Go into more detail, without inventing facts.') }, { label: 'Correct mistakes', run: () => quick('Correct spelling and grammar only.') }, { label: 'As a list', run: () => quick('Turn it into a list of points.') }, { label: 'As a table', run: () => quick('Turn it into a table.') }, '-', { label: 'Something else…', run: () => openAsk(editor) }]}>Change</MenuButton>
    </BubbleMenu>
    {on?.table && <div className="table-tools">{([['Row', () => c().addRowAfter().run()], ['Column', () => c().addColumnAfter().run()], ['Remove row', () => c().deleteRow().run()], ['Remove column', () => c().deleteColumn().run()], ['Remove table', () => c().deleteTable().run()]] as const).map(([l, f]) => <Button key={l} type="button" onMouseDown={(e) => e.preventDefault()} onClick={f}>{l}</Button>)}</div>}
    <EditorContent editor={editor} />
    {slash && hits.length > 0 && <div className="slash-menu" role="listbox" aria-label="Insert" style={{ left: slash.x, top: Math.min(slash.y + 6, window.innerHeight - 330) }}>{hits.map(([l], i) => <Button key={l} role="option" aria-selected={i === Math.min(slash.at, hits.length - 1)} onMouseDown={(e) => { e.preventDefault(); run.current(editor, i) }}>{l}</Button>)}</div>}
    {asking && <form className="page-ask" onSubmit={(e) => { e.preventDefault(); if (asking.x === -1) { setAsking(undefined); if (/^(https?:|mailto:)/i.test(wish)) c().setTextSelection(asking).setLink({ href: wish }).run() } else if (wish.trim()) void ask(asking.from, asking.to, wish.trim()) }}>
      <input autoFocus aria-label={asking.x === -1 ? 'Address' : 'What should be written'} placeholder={asking.x === -1 ? 'https://' : asking.from === asking.to ? 'What should be written here?' : 'How should this part change?'} value={wish} onChange={(e) => setWish(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAsking(undefined); editor.commands.focus() } }} /><Button kind="primary">{asking.x === -1 ? 'Link' : 'Write'}</Button></form>}
    {offer && <div className="page-ask offer" role="region" aria-label="Suggestion">{offer.text === undefined ? <><span className="grow">Writing…</span><Button type="button" onClick={() => { setOffer(undefined); void api.stopPageAsk() }}>Stop</Button></>
      : <><div className="offered" translate="no">{offer.text}</div><div className="row"><Button type="button" kind="primary" autoFocus onClick={() => { put(offer.from, offer.to, offer.text!); setOffer(undefined) }}>{offer.from === offer.to ? 'Insert' : 'Replace'}</Button>{offer.from !== offer.to && <Button type="button" onClick={() => { put(offer.to, offer.to, `\n\n${offer.text}`); setOffer(undefined) }}>Put below</Button>}<Button type="button" onClick={() => void ask(offer.from, offer.to, offer.wish)}>Again</Button><Button type="button" onClick={() => setOffer(undefined)}>Discard</Button></div></>}</div>}
  </div>
}
