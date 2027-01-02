/**
 * Runs inside web pages, in an isolated world the page's own scripts cannot see. Installed by
 * source text, so it must not reference anything outside this function.
 */
export function pageAgent() {
  const g = globalThis as unknown as { __hk?: unknown }
  if (g.__hk) return
  let refs: Element[] = []
  /** Fields we filled with a password. Pages can show those as plain text. */
  const secrets = new WeakSet<Element>()
  let picked: HTMLElement | undefined
  const NAMED = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[role=combobox],[role=textbox],[contenteditable=""],[contenteditable=true],[onclick]'

  /** Top-level viewport rect, adding offsets of same-origin iframes. */
  const rectOf = (el: Element) => {
    const r = el.getBoundingClientRect()
    let x = r.left, y = r.top
    let win: Window | null = el.ownerDocument.defaultView
    while (win && win !== window) {
      const frame: Element | null = win.frameElement
      if (!frame) break
      const f = frame.getBoundingClientRect()
      x += f.left + frame.clientLeft
      y += f.top + frame.clientTop
      win = frame.ownerDocument.defaultView
    }
    return { x, y, w: r.width, h: r.height }
  }
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return false
    return el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  const squash = (s: string | null | undefined, n = 100) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
  const nameOf = (el: Element) => {
    const by = el.getAttribute('aria-labelledby')?.split(/\s+/).map((id) => el.ownerDocument.getElementById(id)?.textContent).join(' ')
    const labels = (el as HTMLInputElement).labels
    const isField = el.matches('input,textarea,select')
    return squash(el.getAttribute('aria-label')) || squash(by) || squash(labels?.[0]?.textContent) ||
      squash(isField ? el.getAttribute('placeholder') : (el as HTMLElement).innerText) ||
      squash(el.querySelector('img[alt]')?.getAttribute('alt')) || squash(el.getAttribute('title')) || squash(el.getAttribute('name')) ||
      // Unlabelled tick boxes and icon buttons: the text beside them says what they are for.
      squash(el.parentElement?.innerText, 60)
  }
  const describe = (el: Element) => {
    const tag = el.tagName.toLowerCase()
    const input = el as HTMLInputElement
    const role = el.getAttribute('role') ?? (tag === 'a' ? 'link' : tag === 'input' ? (input.type === 'submit' ? 'button' : `input:${input.type}`) : tag)
    const bits = [role, JSON.stringify(nameOf(el))]
    if (tag === 'input' && input.type === 'submit' && input.value) bits[1] = JSON.stringify(input.value)
    else if (el.matches('input:not([type=checkbox]):not([type=radio]),textarea') && input.value) {
      bits.push(`value=${input.type === 'password' || secrets.has(el) ? '(hidden)' : JSON.stringify(input.value.slice(0, 80))}`)
    }
    if (tag === 'select') {
      const sel = el as HTMLSelectElement
      bits.push(`value=${JSON.stringify(sel.selectedOptions[0]?.text ?? '')}`, `options=${JSON.stringify([...sel.options].slice(0, 20).map((o) => o.text))}`)
    }
    if (input.checked || el.getAttribute('aria-checked') === 'true') bits.push('checked')
    if (input.disabled || el.getAttribute('aria-disabled') === 'true') bits.push('disabled')
    if (el.getAttribute('aria-expanded')) bits.push(`expanded=${el.getAttribute('aria-expanded')}`)
    return bits.join(' ')
  }

  function* walk(root: Document | ShadowRoot | Element): Generator<Element> {
    for (const el of root.children) {
      if (el === host) continue
      yield el
      if (el.shadowRoot) yield* walk(el.shadowRoot)
      if (el.tagName === 'IFRAME') {
        const doc = (el as HTMLIFrameElement).contentDocument
        if (doc) yield* walk(doc)
      }
      yield* walk(el)
    }
  }

  let stopPicking: (() => void) | undefined
  let host: HTMLElement | undefined
  let cursor: HTMLElement | undefined
  let ring: HTMLElement | undefined
  let box: HTMLElement | undefined
  const ensureOverlay = () => {
    if (host?.isConnected) return
    host = document.createElement('div')
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647'
    const root = host.attachShadow({ mode: 'closed' })
    const make = (css: string) => {
      const e = document.createElement('div')
      e.style.cssText = css
      root.append(e)
      return e
    }
    box = make('position:absolute;border:2px solid #f0a35e;border-radius:6px;opacity:0;transition:opacity .2s;box-shadow:0 0 0 4px #f0a35e33')
    ring = make('position:absolute;width:36px;height:36px;margin:-18px;border-radius:50%;background:#f0a35e;opacity:0')
    cursor = make('position:absolute;left:0;top:0;width:28px;height:28px;filter:drop-shadow(0 2px 4px #0008)')
    const NS = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('viewBox', '0 0 28 28')
    const arrow = document.createElementNS(NS, 'path')
    arrow.setAttribute('d', 'M2 2 L2 21 L7.5 16.5 L11 24.5 L15 22.8 L11.6 15 L19 14.5 Z')
    arrow.setAttribute('fill', '#f0a35e')
    arrow.setAttribute('stroke', '#fff')
    arrow.setAttribute('stroke-width', '1.6')
    svg.append(arrow)
    cursor.append(svg)
    document.documentElement.append(host)
  }

  const words = (el: Element) => (el.matches('input[type=submit],input[type=button]') ? (el as HTMLInputElement).value : nameOf(el))
  const PAYS = /\b(pay( now| with| \W?[\d.,]+)?|buy( now| it)?|purchase|place (your |the )?order|order now|complete (your |the )?(order|purchase|payment|booking)|confirm (and pay|payment|order|purchase|booking|transfer)|submit (order|payment)|book now|reserve now|donate|subscribe now|start (paid )?(plan|subscription)|send money|transfer( money| funds| now)?|place (a )?bid)\b|jetzt (kaufen|bezahlen|bestellen)|zahlungspflichtig|kostenpflichtig|^(bezahlen|kaufen)$|acheter|payer|commander|comprar|pagar|acquista|paga ora|betalen|köp|betala|купить|оплатить|購入|支払|购买|支付|付款/i
  const DELETES = /^(permanently |yes, )?(delete|erase|deactivate|empty (the )?(trash|bin)|remove (permanently|account)|close (my |your )?account)\b|löschen$|^(supprimer|eliminar|borrar|elimina|excluir|apagar|verwijder\w*|usuń|удалить)(\s|$)|^(删除|削除|삭제)/i
  const CARD = /^cc-|card.?(number|no\b|holder)|\bcvc|\bcvv|security.?code|\biban\b|account.?number|routing.?number|sort.?code/i
  const PERSON = /passport|\bssn\b|social.?security|tax.?(id|number)|national.?id|driver.?s?.?licen|identity.?(card|number)|one-time-code|\botp\b/i
  /** What an action here could set off, so that the user is asked first. */
  const riskOf = (el: Element | null | undefined, enter = false): { kind: 'pay' | 'send' | 'delete' | 'card' | 'identity'; name: string } | undefined => {
    if (!el) return
    if (el.tagName === 'IFRAME') return /stripe|paypal|adyen|braintree|checkout|klarna|squareup|mollie|pay\.google|razorpay/i.test((el as HTMLIFrameElement).src) ? { kind: 'card', name: 'a payment form' } : undefined
    const field = el.matches('input:not([type=submit]):not([type=button]):not([type=image]):not([type=checkbox]):not([type=radio]),textarea') ? el as HTMLInputElement : undefined
    if (field && !enter) {
      const about = [field.autocomplete, field.name, field.id, nameOf(field)], says = (re: RegExp) => about.some((x) => x && re.test(x))
      return says(CARD) ? { kind: 'card', name: nameOf(field) } : says(PERSON) ? { kind: 'identity', name: nameOf(field) } : undefined
    }
    const form = (el as HTMLInputElement).form ?? el.closest('form'), button = field ? undefined : el.closest('button,input[type=submit],input[type=button],input[type=image],[role=button],a[href]')
    if (button && PAYS.test(words(button))) return { kind: 'pay', name: words(button) }
    if (button && DELETES.test(words(button).trim())) return { kind: 'delete', name: words(button) }
    if (!form || (button ? !button.matches('button:not([type]),button[type=submit],input[type=submit],input[type=image]') : !field)) return
    const main = [...form.querySelectorAll('button,input[type=submit]')].find((b) => PAYS.test(words(b)))
    if (field && main) return { kind: 'pay', name: words(main) }
    // Searching changes nothing.
    if (form.method === 'get' && form.hasAttribute('action') || form.matches('[role=search]') || form.querySelector('input[type=search],[role=searchbox]')) return
    return { kind: 'send', name: button ? words(button) : 'the form' }
  }

  /** What a finger of somebody who watches moves, from its touch on. */
  const held: { under?: Element[] } = {}
  g.__hk = {
    snapshot(max: number) {
      refs = []
      const seen: { line: string; near: boolean }[] = []
      let skipped = 0
      for (const el of walk(document)) {
        const heading = /^H[1-3]$/.test(el.tagName)
        if (!heading && !el.matches(NAMED)) continue
        if (!visible(el)) continue
        const r = rectOf(el)
        const near = r.y + r.h > 0 && r.y < innerHeight && r.x + r.w > 0 && r.x < innerWidth
        if (heading) {
          const text = squash((el as HTMLElement).innerText)
          if (text) seen.push({ line: `# ${text}`, near })
          continue
        }
        if (refs.length >= max) { skipped++; continue }
        refs.push(el)
        seen.push({ line: `[${refs.length}] ${describe(el)}${near ? '' : ' (offscreen)'}`, near })
      }
      return {
        url: location.href, title: document.title, lines: seen.map((x) => x.line), skipped,
        scroll: `${Math.round(scrollY)} of ${Math.max(0, document.documentElement.scrollHeight - innerHeight)}px`,
      }
    },
    text(max: number) {
      const t = document.body?.innerText.replace(/\n{3,}/g, '\n\n') ?? ''
      return { text: t.slice(0, max), total: t.length }
    },
    locate(ref: number) {
      const el = refs[ref - 1]
      if (!el) return { error: `There is no element [${ref}]. Use the newest element list.` }
      if (!el.isConnected) return { error: `Element [${ref}] is gone because the page changed. Call browser_elements for a new list.` }
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      const r = rectOf(el)
      const x = r.x + r.w / 2, y = r.y + r.h / 2
      let covered: string | undefined
      if (el.ownerDocument === document && el.getRootNode() === document) {
        const top = document.elementFromPoint(x, y)
        const label = (el as HTMLInputElement).labels?.[0]
        if (top && !el.contains(top) && !top.contains(el) && !label?.contains(top)) covered = describe(top)
      }
      return { x, y, rect: r, covered, password: el.matches('input[type=password]'), select: el.tagName === 'SELECT', file: el.matches('input[type=file]'), risk: riskOf(el) }
    },
    focused() {
      const el = document.activeElement
      return { risk: riskOf(el), send: riskOf(el, true), active: document.hasFocus() && el?.tagName !== 'IFRAME', password: !!el?.matches('input[type=password]'), editable: !!el?.matches('input,textarea,[contenteditable]') }
    },
    select(ref: number, option: string) {
      const el = refs[ref - 1] as HTMLSelectElement | undefined
      if (el?.tagName !== 'SELECT') return { error: `[${ref}] is not a dropdown.` }
      const hit = [...el.options].find((o) => o.text.trim() === option || o.value === option)
      if (!hit) return { error: `No option "${option}". Options: ${[...el.options].map((o) => o.text.trim()).join(', ')}` }
      el.value = hit.value
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return {}
    },
    riskAt(x: number, y: number) {
      let el = document.elementFromPoint(x, y)
      while (el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner }
      const risk = riskOf(el?.closest(NAMED) ?? el)
      return { risk, password: !!el?.matches('input[type=password]') }
    },
    /** Puts what is known of the user into the fields that ask for it. Returns the names of those fields. */
    fillContact(c: Record<string, string>) {
      const [first = '', ...rest] = (c.name ?? '').trim().split(/\s+/), last = rest.join(' ')
      const KINDS: [RegExp, string | undefined][] = [
        [/given-name|first.?name|vorname|prénom/i, first], [/family-name|last.?name|surname|nachname/i, last], [/organi[sz]ation|company|firma/i, c.company], [/e-?mail/i, c.email], [/\btel\b|phone|mobile|telefon/i, c.phone],
        [/postal-code|post.?code|zip|plz/i, c.postcode], [/address-level2|\bcity\b|town|\bort\b|stadt/i, c.city], [/address-level1|state|province|region|county/i, c.region], [/country/i, c.country], [/street|address-line1|address.?1|^address$|straße/i, c.street], [/^name$|full.?name|your name|\bname\b/i, c.name],
      ]
      const done: string[] = []
      for (const el of walk(document)) {
        if (!el.matches('input,textarea,select') || !visible(el)) continue
        const f = el as HTMLInputElement
        if (f.disabled || f.readOnly || (f.value && f.tagName !== 'SELECT') || /password|hidden|checkbox|radio|submit|button|file|search/.test(f.type) || CARD.test(f.autocomplete)) continue
        const about = [f.autocomplete.replace(/\b(on|off|shipping|billing|section-\S+)\b/g, '').trim(), f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : '', f.name, f.id, nameOf(f)].filter(Boolean)
        const value = about.map((a) => KINDS.find(([re]) => re.test(a))).find(Boolean)?.[1]
        if (!value) continue
        if (f.tagName === 'SELECT') {
          const o = [...(el as HTMLSelectElement).options].find((x) => x.text.trim().toLowerCase() === value.toLowerCase() || x.value.toLowerCase() === value.toLowerCase())
          if (!o) continue
          f.value = o.value
        } else { f.focus(); f.value = value }
        f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true }))
        done.push(nameOf(f) || f.name)
      }
      return done
    },
    /** Looks for common faults of a page. */
    check() {
      const out: string[] = [], add = (what: string, els: Element[]) => { if (els.length) out.push(`${what}: ${els.length}\n${els.slice(0, 5).map((e) => `    ${e.outerHTML.replace(/\s+/g, ' ').slice(0, 160)}`).join('\n')}`) }
      const all = [...walk(document)].slice(0, 20_000), shown = all.filter(visible)
      const rgb = (c: string) => { const n = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return { r: n[0]!, g: n[1]!, b: n[2]!, a: n[3] ?? 1 } }
      const light = (c: { r: number; g: number; b: number }) => { const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
      const behind = (el: Element | null) => { for (; el; el = el.parentElement) { const s = getComputedStyle(el); if (s.backgroundImage !== 'none') return; const c = rgb(s.backgroundColor); if (c.a > 0.95) return c } return { r: 255, g: 255, b: 255, a: 1 } }
      const faint = shown.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())).filter((el) => {
        const s = getComputedStyle(el), bg = behind(el), size = parseFloat(s.fontSize), big = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700)
        if (!bg) return false
        const [a, b] = [light(rgb(s.color)), light(bg)].sort((x, y) => y - x)
        return (a! + 0.05) / (b! + 0.05) < (big ? 3 : 4.5)
      })
      const named = (el: Element) => !!(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || (el as HTMLElement).innerText?.trim() || el.getAttribute('title') || el.querySelector('img[alt]:not([alt=""]),svg title') || (el as HTMLInputElement).value)
      if (!document.title.trim()) out.push('The page has no title')
      if (!document.documentElement.lang) out.push('The language of the page is not given (lang on html)')
      if (!document.querySelector('meta[name=viewport]')) out.push('No viewport is set, so phones show the page small')
      if (!document.querySelector('meta[name=description]')) out.push('No description for search engines')
      const h1 = shown.filter((e) => e.tagName === 'H1').length
      if (h1 !== 1) out.push(`${h1} main headings (h1) instead of one`)
      const wide = document.documentElement.scrollWidth - innerWidth
      if (wide > 1) { out.push(`The page is ${wide} px wider than the window, so it scrolls sideways`); add('Elements that reach beyond the right edge', shown.filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.children.length)) }
      add('Pictures without a text for those who cannot see them (alt)', shown.filter((e) => e.matches('img:not([alt])')))
      add('Pictures that did not load', shown.filter((e) => e.tagName === 'IMG' && (e as HTMLImageElement).complete && !(e as HTMLImageElement).naturalWidth))
      add('Fields without a label', shown.filter((e) => e.matches('input:not([type=hidden]):not([type=submit]):not([type=button]),select,textarea') && !(e as HTMLInputElement).labels?.length && !e.getAttribute('aria-label') && !e.getAttribute('aria-labelledby') && !e.getAttribute('title')))
      add('Buttons and links without a name', shown.filter((e) => e.matches('button,a[href],[role=button]') && !named(e)))
      add('Text that is hard to read against its background', faint)
      add('Targets that are too small to tap', innerWidth < 600 ? shown.filter((e) => { const r = e.getBoundingClientRect(); return e.matches('button,[role=button],select,input') && (r.width < 24 || r.height < 24) }) : [])
      const ids = new Map<string, Element[]>()
      for (const e of all) if (e.id) ids.set(e.id, [...ids.get(e.id) ?? [], e])
      add('Ids used more than once', [...ids.values()].filter((x) => x.length > 1).map((x) => x[1]!))
      add('Unencrypted parts in an encrypted page', location.protocol === 'https:' ? all.filter((e) => /^http:/.test((e as HTMLImageElement).src ?? '')) : [])
      return out
    },
    cursor(x: number, y: number, ms: number) {
      ensureOverlay()
      host!.style.display = ''
      cursor!.style.transition = ms ? `transform ${ms}ms cubic-bezier(.3,.1,.2,1)` : 'none'
      cursor!.style.transform = `translate(${x - 2}px,${y - 2}px)`
    },
    highlight(r?: { x: number; y: number; w: number; h: number }) {
      ensureOverlay()
      if (r) box!.style.cssText += `;left:${r.x - 4}px;top:${r.y - 4}px;width:${r.w + 4}px;height:${r.h + 4}px`
      box!.style.opacity = r ? '1' : '0'
    },
    ripple(x: number, y: number) {
      ensureOverlay()
      ring!.style.left = `${x}px`
      ring!.style.top = `${y}px`
      ring!.animate([{ opacity: 0.7, transform: 'scale(.2)' }, { opacity: 0, transform: 'scale(1.6)' }], { duration: 450, easing: 'ease-out' })
    },
    /** Tells of what the user does, by the names of things. The mark keeps the page from adding steps of its own. */
    record(mark: string) {
      const was = (g as { __hkStop?: () => void }).__hkStop
      was?.()
      const tell = (did: string) => console.debug(`${mark}${did}`)
      const kind = (el: Element) => el.getAttribute('role') ?? ({ A: 'link', BUTTON: 'button', SELECT: 'choice', TEXTAREA: 'field', INPUT: ['submit', 'button'].includes((el as HTMLInputElement).type) ? 'button' : ['checkbox', 'radio'].includes((el as HTMLInputElement).type) ? 'tick box' : 'field' } as Record<string, string>)[el.tagName] ?? 'element'
      const called = (el: Element) => `the ${kind(el)} ${JSON.stringify((el as HTMLInputElement).type === 'submit' && (el as HTMLInputElement).value ? (el as HTMLInputElement).value : nameOf(el))}`
      const click = (e: Event) => {
        const at = e.composedPath()[0]
        const el = e.isTrusted && at instanceof Element ? at.closest(NAMED) ?? (nameOf(at) ? at : undefined) : undefined
        if (el && !el.matches('select,textarea,input:not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio])')) tell(`Click ${called(el)}`)
      }
      const change = (e: Event) => {
        const el = e.composedPath()[0] as HTMLInputElement
        if (!e.isTrusted || !el.matches?.('input,textarea,select') || ['checkbox', 'radio', 'submit', 'button'].includes(el.type)) return
        if (el.type === 'file') return tell(`Choose a file for ${called(el)}`)
        // Never what is secret.
        const hidden = el.type === 'password' || secrets.has(el) || /cc-|one-time|password/.test(el.autocomplete)
        tell(`${el.tagName === 'SELECT' ? `Choose ${JSON.stringify((el as unknown as HTMLSelectElement).selectedOptions[0]?.text ?? '')} in` : hidden ? 'Fill in the secret of' : `Type ${JSON.stringify(el.value.slice(0, 500))} into`} ${called(el)}`)
      }
      const key = (e: KeyboardEvent) => { if (e.isTrusted && e.key === 'Enter' && (e.composedPath()[0] as Element).matches?.('input')) tell('Press Enter') }
      addEventListener('click', click, true); addEventListener('change', change, true); addEventListener('keydown', key, true)
      ;(g as { __hkStop?: () => void }).__hkStop = () => { removeEventListener('click', click, true); removeEventListener('change', change, true); removeEventListener('keydown', key, true) }
    },
    stopRecord() { (g as { __hkStop?: () => void }).__hkStop?.() },
    /** Lets the user point at an element. Resolves with its description, or nothing on Escape. */
    pick() {
      ensureOverlay()
      host!.style.display = ''
      stopPicking?.()
      return new Promise((resolve) => {
        let from: { x: number; y: number } | undefined, area: { x: number; y: number; w: number; h: number } | undefined
        const over = (e: Event) => {
          const el = e.composedPath()[0], m = e as MouseEvent
          if (from) { area = { x: Math.min(from.x, m.clientX), y: Math.min(from.y, m.clientY), w: Math.abs(m.clientX - from.x), h: Math.abs(m.clientY - from.y) }; if (area.w > 8 && area.h > 8) return (g.__hk as { highlight(r: object): void }).highlight(area); area = undefined }
          if (el instanceof Element) (g.__hk as { highlight(r: object): void }).highlight(rectOf(el))
        }
        const done = (value?: object) => {
          for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup']) removeEventListener(t, block, true)
          removeEventListener('mousemove', over, true)
          removeEventListener('click', click, true)
          removeEventListener('keydown', key, true)
          ;(g.__hk as { highlight(): void }).highlight()
          document.documentElement.style.cursor = ''
          stopPicking = undefined
          resolve(value)
        }
        const block = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); if (e.type === 'mousedown') from = { x: (e as MouseEvent).clientX, y: (e as MouseEvent).clientY } }
        const click = (e: Event) => {
          block(e)
          if (area) {
            // What lies in it for the most part tells the agent which piece is meant.
            const a = area, inside = [...walk(document)].filter((n) => { const r = rectOf(n); return visible(n) && r.x >= a.x - 4 && r.y >= a.y - 4 && r.x + r.w <= a.x + a.w + 4 && r.y + r.h <= a.y + a.h + 4 })
            const top = inside.filter((n) => !inside.includes(n.parentElement!)).slice(0, 6)
            return done({ path: `area ${Math.round(a.x)},${Math.round(a.y + scrollY)} ${Math.round(a.w)}x${Math.round(a.h)}: ${top.map((n) => n.tagName.toLowerCase() + (n.id ? `#${n.id}` : [...n.classList].slice(0, 2).map((c) => `.${c}`).join(''))).join(', ')}`, text: squash(top.map((n) => (n as HTMLElement).innerText).join(' '), 200), rect: a, area: true })
          }
          const el = e.composedPath()[0] as Element
          picked = el as HTMLElement
          const path: string[] = []
          for (let n: Element | null = el; n && path.length < 5 && n !== document.documentElement; n = n.parentElement) {
            path.unshift(n.tagName.toLowerCase() + (n.id ? `#${n.id}` : [...n.classList].slice(0, 2).map((c) => `.${c}`).join('')))
          }
          done({ path: path.join(' > '), text: squash((el as HTMLElement).innerText, 120), rect: rectOf(el) })
        }
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { block(e); done() } }
        for (const t of ['pointerdown', 'pointerup', 'mousedown', 'mouseup']) addEventListener(t, block, true)
        addEventListener('mousemove', over, true)
        addEventListener('click', click, true)
        addEventListener('keydown', key, true)
        document.documentElement.style.cursor = 'crosshair'
        stopPicking = () => done()
      })
    },
    stopPick() { stopPicking?.() },
    /** Tries styles on the picked element. Returns what it looks like now. */
    style(css: Record<string, string>) {
      if (!picked?.isConnected) return {}
      for (const [k, v] of Object.entries(css)) if (k !== 'text') picked.style.setProperty(k, v, v ? 'important' : '')
      if (css.text !== undefined && !picked.children.length) picked.textContent = css.text
      const now = getComputedStyle(picked)
      return { ...Object.fromEntries(['color', 'background-color', 'font-size', 'font-weight', 'line-height', 'padding', 'margin', 'border-radius', 'width'].map((k) => [k, now.getPropertyValue(k)])), ...(!picked.children.length && { text: picked.textContent ?? '' }) }
    },
    /** Resolves once, when the user sends a password. */
    watchLogin() {
      return new Promise((resolve) => {
        const look = () => {
          const fields = [...document.querySelectorAll('input')].filter(visible)
          const passwords = fields.filter((f) => f.type === 'password' && f.value)
          // Where a password is changed, the new one counts.
          const pass = passwords.find((f) => f.autocomplete === 'new-password') ?? passwords[0]
          if (!pass) return
          const before = fields.slice(0, fields.indexOf(pass)).filter((f) => /^(text|email|tel)$/.test(f.type) && f.value)
          const hidden = document.querySelector<HTMLInputElement>('input[autocomplete=username],input[type=hidden][name*=user i],input[type=hidden][name*=email i],input[type=hidden][name=identifier]')
          for (const t of ['submit', 'click', 'keydown']) removeEventListener(t, on, true)
          resolve({ username: (before.find((f) => /user|email/i.test(f.autocomplete)) ?? before.at(-1))?.value ?? hidden?.value ?? '', password: pass.value })
        }
        const on = (e: Event) => {
          if (e.type === 'keydown' && ((e as KeyboardEvent).key !== 'Enter' || !(e.target as Element).matches?.('input'))) return
          if (e.type === 'click' && !(e.composedPath()[0] as Element).closest?.('button,input[type=submit],[role=button]')) return
          look()
        }
        for (const t of ['submit', 'click', 'keydown']) addEventListener(t, on, true)
      })
    },
    /** Puts a saved login into the page. Says which fields were there. */
    fillLogin(username: string, password: string) {
      const fields = [...document.querySelectorAll('input')].filter((f) => visible(f) && !f.disabled && !f.readOnly)
      const pass = fields.find((f) => f.type === 'password' && f.autocomplete !== 'new-password')
      const names = fields.slice(0, pass ? fields.indexOf(pass) : undefined).filter((f) => /^(text|email|tel)$/.test(f.type))
      const name = names.find((f) => /user|email/i.test(`${f.autocomplete} ${f.name} ${f.id} ${f.type}`)) ?? (pass ? names.at(-1) : undefined)
      const put = (f: HTMLInputElement, v: string) => {
        f.focus()
        f.value = v
        f.dispatchEvent(new Event('input', { bubbles: true }))
        f.dispatchEvent(new Event('change', { bubbles: true }))
      }
      if (name && username) put(name, username)
      if (pass) { secrets.add(pass); put(pass, password) }
      return { name: !!name, password: !!pass }
    },
    overlay(show: boolean) {
      if (host) host.style.display = show ? '' : 'none'
    },
    /** Scrolls what lies there, all in parts of the window. False when only the browser can do it. */
    async drag(x: number, y: number, dx: number, dy: number, fresh: boolean) {
      if (fresh || !held.under) {
        let e: Element | null = document.elementFromPoint(x * innerWidth, y * innerHeight)
        while (e?.shadowRoot) { const inner: Element | null = e.shadowRoot.elementFromPoint(x * innerWidth, y * innerHeight); if (!inner || inner === e) break; e = inner }
        if (e && /^(iframe|frame|embed|object|canvas)$/i.test(e.tagName)) { held.under = undefined; return false }
        // Usually <body> scrolls the window. Where <html> may not scroll, it is a box like others.
        const found: Element[] = [], box = document.scrollingElement !== document.body && getComputedStyle(document.documentElement).overflowY !== 'visible'
        for (; e; e = e.parentElement ?? ((e.getRootNode() as ShadowRoot).host ?? null)) if (e !== document.documentElement && (box || e !== document.body) && /auto|scroll|overlay/.test(getComputedStyle(e).overflow) && (e.scrollHeight > e.clientHeight || e.scrollWidth > e.clientWidth)) found.push(e)
        held.under = [...found, document.scrollingElement ?? document.documentElement]
      }
      for (const e of held.under) {
        const { scrollLeft, scrollTop } = e
        e.scrollBy({ left: dx * innerWidth, top: dy * innerHeight, behavior: 'instant' })
        if (e.scrollLeft !== scrollLeft || e.scrollTop !== scrollTop) break
      }
      // Until it is drawn. A page out of sight may not get to that.
      await Promise.race([new Promise((r) => requestAnimationFrame(r)), new Promise((r) => setTimeout(r, 30))])
      return true
    },
    /** Words between two places, given as parts of the window. */
    selectText(x1: number, y1: number, x2: number, y2: number) {
      const s = getSelection(), at = (x: number, y: number) => document.caretRangeFromPoint(Math.max(0, Math.min(innerWidth - 1, x * innerWidth)), Math.max(0, Math.min(innerHeight - 1, y * innerHeight)))
      const a = at(x1, y1), b = at(x2, y2)
      if (!s || !a || !b) return ''
      const back = a.compareBoundaryPoints(Range.START_TO_START, b) > 0, [first, last] = back ? [b, a] : [a, b], edge = (r: Range, way: 'backward' | 'forward') => {
        s.collapse(r.startContainer, r.startOffset)
        // To the far side first and back, or the edge of a word would lead to the word beside it.
        s.modify('move', way === 'backward' ? 'forward' : 'backward', 'character'); s.modify('move', way, 'word')
        return { node: s.anchorNode, offset: s.anchorOffset }
      }
      const start = edge(first!, 'backward'), stop = edge(last!, 'forward')
      if (!start.node || !stop.node) return ''
      s.setBaseAndExtent(start.node, start.offset, stop.node, stop.offset)
      return s.toString().trim()
    },
    size: () => ({ w: innerWidth, h: innerHeight, left: scrollX, top: scrollY, born: performance.timeOrigin }),
  }
}
