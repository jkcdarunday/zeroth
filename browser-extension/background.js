// Pages are read only when the user asks for it from the menu; nothing is watched.
const ITEMS = [['selection', 'Ask Zeroth about this selection', ['selection']], ['page', 'Ask Zeroth about this page', ['page', 'link', 'image']], ['video', 'Ask Zeroth about this video', ['page', 'video']]]
chrome.runtime.onInstalled.addListener(() => { for (const [id, title, contexts] of ITEMS) chrome.contextMenus.create({ id, title, contexts, documentUrlPatterns: ['http://*/*', 'https://*/*'] }) })
chrome.action.onClicked.addListener((tab) => void chrome.sidePanel.open({ windowId: tab.windowId }))

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  // Must come first, while the click still counts.
  void chrome.sidePanel.open({ windowId: tab.windowId })
  let text = ''
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [info.frameId ?? 0] }, func: read, args: [info.menuItemId] })
    text = r?.result ?? ''
  } catch (e) { text = info.selectionText ?? `(This page cannot be read: ${e.message})` }
  await chrome.storage.session.set({ shared: { name: `${info.menuItemId === 'selection' ? 'Selected on' : info.menuItemId === 'video' ? 'Video on' : 'Page'} ${tab.title ?? ''}`.slice(0, 80), text: `${tab.url}\n\n${text}`, at: Date.now() } })
})

/** Runs in the page. */
function read(what) {
  const cut = (s) => s.replace(/\n{3,}/g, '\n\n').trim().slice(0, 60000)
  if (what === 'selection') return cut(String(getSelection()))
  if (what === 'page') return cut((document.querySelector('main, article, [role=main]') ?? document.body).innerText || document.body.innerText)
  const videos = [...document.querySelectorAll('video')], v = videos.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]
  if (!v) return 'There is no video on this page.'
  const time = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
  const track = [...v.textTracks].find((t) => t.mode !== 'disabled') ?? v.textTracks[0]
  const load = () => new Promise((ok) => { if (!track) return ok([]); if (track.mode === 'disabled') track.mode = 'hidden'; let n = 0; const look = () => (track.cues?.length || n++ > 15 ? ok([...(track.cues ?? [])]) : setTimeout(look, 200)); look() })
  return load().then((cues) => {
    let lines = cues.map((c) => `${time(c.startTime)} ${c.text.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')}`)
    // Some sites draw captions by themselves and show them all in a list.
    if (!lines.length) lines = [...document.querySelectorAll('ytd-transcript-segment-renderer, [class*="transcript" i] [class*="segment" i]')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean)
    return cut(`${document.title}\nNow at ${time(v.currentTime)} of ${time(v.duration || 0)}.\n\n${lines.length ? `What is said:\n${lines.join('\n')}` : 'This video offers no captions here. If the site has a transcript, open it on the page and ask again.'}`)
  })
}
