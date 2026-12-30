import { Camera, ChevronLeft, Circle, LoaderCircle, Mic, MicOff, MoreHorizontal, PackagePlus, Smartphone, Square, Volume2, VolumeX } from 'lucide-react'
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import type { AndroidFrame, AndroidHand, AndroidOffer, AndroidSettings, AndroidState, AndroidSystem } from '../../shared/android'
import type { ImageData } from '../../shared/types'
import { api, bridge } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import { pass } from './voice'

export const ANDROID_OPTIONS = 'zeroth:android-options'
const options = () => window.dispatchEvent(new CustomEvent(ANDROID_OPTIONS))

const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`
/** Keys that Android knows by number. Letters go as text. */
const KEYS: Record<string, number> = { Enter: 66, Backspace: 67, Delete: 112, Tab: 61, Escape: 4, ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22, Home: 122, End: 123, PageUp: 92, PageDown: 93 }

/** The Android phone, to watch and to use. There is one for all threads. */
export function Android({ hand, settings, microphone, onSettings, onTerminal, onMark, onError }: { hand?: AndroidHand; settings: AndroidSettings; /** The device from the voice settings. */ microphone: string; onSettings(patch: Partial<AndroidSettings>): void; onTerminal(): void; onMark(image: ImageData): void; onError(e: unknown): void }) {
  const [state, setState] = useState<AndroidState>(), [offer, setOffer] = useState<AndroidOffer>(), [said, setSaid] = useState<string>()
  useEffect(() => { void api.androidState().then(setState, onError); return bridge.onEvent((e) => { if (e.type === 'android') setState(e.state) }) }, [])
  const needs = !!state && !state.ready && !state.problem && !state.setup
  useEffect(() => { setOffer(undefined); if (needs) api.androidOffer().then(setOffer, (e: Error) => setSaid(e.message)) }, [needs, settings.system])
  // The chosen version may be missing while another one is here, such as that of Android Studio.
  const [here, setHere] = useState<AndroidSystem>()
  useEffect(() => { setHere(undefined); if (needs && settings.system) api.androidSystems().then((all) => setHere(all.find((x) => x.here)), () => {}) }, [needs, settings.system])
  const start = () => { setSaid(undefined); void api.androidStart().catch(() => {}) }
  if (!state) return <p className="hint">Looking…</p>
  if (state.phase === 'on') return <Screen microphone={microphone} {...{ hand, settings, onSettings, onTerminal, onMark, onError }} app={state.app} outdated={state.outdated} installing={state.installing} wants={state.wants} />
  const busy = state.phase !== 'off' || !!state.setup, share = state.setup?.total ? state.setup.done / state.setup.total : undefined
  return (
    <div className="android-off">
      <Smartphone aria-hidden />
      <h2>{state.phase === 'starting' ? 'Android is starting' : state.phase === 'stopping' ? 'Saving what is open' : 'An Android phone for you and the agent'}</h2>
      {!busy && <p>{state.ready ? 'It runs on this computer, apart from your own phone and files. The agent can open apps, tap and type while you watch.' : 'It runs on this computer. The agent can open apps, tap and type while you watch, and try out apps that it builds.'}</p>}
      {state.phase === 'starting' && <p>The first start takes about half a minute, later ones about ten seconds.</p>}
      {state.problem && <div className="notice"><span>{state.problem.text}</span>{state.problem.command && <code translate="no">{state.problem.command}</code>}<span className="row">{state.problem.command && <Button type="button" onClick={() => void navigator.clipboard.writeText(state.problem!.command!)}>Copy the command</Button>}<Button type="button" onClick={() => void api.androidState().then(setState, onError)}>Check again</Button></span></div>}
      {(state.error ?? said) && !busy && <p className="warning" role="alert">{state.error ?? said}</p>}
      {state.setup && <><p role="status">{state.setup.what === 'Unpacking' ? 'Unpacking…' : state.setup.total ? `Fetching ${gb(state.setup.done)} of ${gb(state.setup.total)}` : 'Asking Google what is needed…'}</p><progress value={share} max={1} /><Button type="button" onClick={() => void api.androidCancel()}>Stop</Button></>}
      {needs && here && <><p>The version chosen in the options is not on this computer, but {here.name} is.</p><Button type="button" kind="primary" onClick={() => onSettings({ system: here.id })}>Use {here.name}</Button></>}
      {needs && offer && <>
        <p>{offer.more ? `${offer.image} comes from Google: ${gb(offer.bytes)} to fetch, and about ${gb(offer.disk)} on the disk.` : `${offer.image} and its emulator come from Google: ${gb(offer.bytes)} to fetch, and about ${gb(offer.disk)} on the disk.`}</p>
        {offer.arm && <p>It also runs apps made for ARM phones, as most APK files are. A smaller version without that is in the options.</p>}
        <details><summary>The licence of Google</summary><pre translate="no">{offer.licence}</pre></details>
        <small>Google allows it for developing and trying out apps. Zeroth itself has nothing to do with Google.</small>
        <Button type="button" className={here ? undefined : 'primary'} onClick={() => { setSaid(undefined); void api.androidSetUp().catch(onError) }}>Agree and set up</Button>
      </>}
      {state.ready && !state.problem && !busy && <><Button type="button" kind="primary" onClick={start}>Start</Button>
        <small>{state.kit!.image}<br />{state.kit!.own ? 'Fetched by Zeroth' : 'From the Android SDK on this computer, which stays as it is'}</small></>}
      {!busy && <Button type="button" kind="link" onClick={options}>Options</Button>}
      {(state.phase === 'starting' || state.phase === 'stopping') && <LoaderCircle className="spin" />}
    </div>
  )
}

/** An app for ARM on a phone that cannot run it, with the way out. */
function ForArm({ wants: { file, system }, onError }: { wants: NonNullable<AndroidState['wants']>; onError(e: unknown): void }) {
  return (
    <div className="notice" role="alert"><span>{`${file.split(/[\\/]/).pop()} is made for ARM phones, which this Android cannot run. ${system.name} can${system.here ? ' and is here already' : `, ${gb(system.bytes ?? 0)} from Google`}. It gets a phone of its own: your apps and files stay on this one.`}</span>
      <span className="row"><Button type="button" kind="primary" onClick={() => void api.androidArm(true).catch(onError)}>{system.here ? 'Change and install' : 'Fetch it and install'}</Button><Button type="button" onClick={() => void api.androidArm(false).catch(onError)}>Not now</Button></span></div>
  )
}

/** The picture comes straight from the emulator, or as video, which the window decodes itself. */
function Screen({ hand, settings, microphone, onSettings, onTerminal, app, outdated, installing, wants, onMark, onError }: { installing?: string; wants?: AndroidState['wants']; hand?: AndroidHand; settings: AndroidSettings; /** The device from the voice settings. */ microphone: string; onSettings(patch: Partial<AndroidSettings>): void; onTerminal(): void; app?: string; outdated?: boolean; onMark(image: ImageData): void; onError(e: unknown): void }) {
  const canvas = useRef<HTMLCanvasElement>(null), pressed = useRef(false), moved = useRef<{ x: number; y: number }>(undefined), moving = useRef(false), [size, setSize] = useState<{ w: number; h: number }>(), [busy, setBusy] = useState<string>()
  useEffect(() => {
    let decoder: VideoDecoder | undefined, config: Uint8Array | undefined, live = true, retry: ReturnType<typeof setTimeout> | undefined
    const again = () => { clearTimeout(retry); retry = setTimeout(() => { if (live) watch() }, 700) }
    const watch = () => { decoder?.close(); decoder = undefined; config = undefined; api.androidWatch(true, settings.sound).catch(again) }
    const open = (codec: string) => {
      const d = new VideoDecoder({
        output: (f) => {
          const c = canvas.current
          if (c && live) { if (c.width !== f.displayWidth || c.height !== f.displayHeight) { c.width = f.displayWidth; c.height = f.displayHeight; setSize({ w: f.displayWidth, h: f.displayHeight }) } c.getContext('2d')!.drawImage(f, 0, 0) }
          f.close()
        },
        error: again,
      })
      d.configure({ codec, optimizeForLatency: true })
      return d
    }
    /** As it lies on the panel. Android turns what it draws there, so it is turned back. */
    const draw = ({ raw, data, at }: AndroidFrame) => {
      const c = canvas.current
      if (!c || !raw || !live) return
      const g = c.getContext('2d')!, { width, height, turned } = raw
      if (!width) { g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); return }
      const across = turned % 2 === 1, w = across ? height : width, h = across ? width : height
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; setSize({ w, h }) }
      const f = new VideoFrame(data as Uint8Array<ArrayBuffer>, { format: 'RGBX', codedWidth: width, codedHeight: height, timestamp: at })
      g.setTransform(1, 0, 0, 1, w / 2, h / 2); g.rotate(-turned * Math.PI / 2); g.drawImage(f, -width / 2, -height / 2); g.resetTransform(); f.close()
    }
    const play = speaker()
    const off = bridge.onFrame?.((f: AndroidFrame) => {
      if (f.sound) return play(f.data)
      if (f.raw) return draw(f)
      if (f.config) { config = f.data; if (decoder?.state === 'configured') decoder.close(); decoder = open(codecOf(f.data)); return }
      if (!decoder || decoder.state !== 'configured') return
      // The first picture has to come with the description of the video.
      const data = f.key && config ? join(config, f.data) : f.data
      if (f.key) config = undefined
      try { decoder.decode(new EncodedVideoChunk({ type: f.key ? 'key' : 'delta', timestamp: f.at, data })) } catch { again() }
    })
    watch()
    return () => { live = false; clearTimeout(retry); off?.(); play(); if (decoder && decoder.state !== 'closed') decoder.close(); void api.androidWatch(false, false).catch(() => {}) }
  }, [settings.sound, settings.fps, settings.video])
  // The phone hears the user only while this is on, and never after the panel was closed.
  const [talking, setTalking] = useState(false)
  useEffect(() => {
    if (!talking) return
    let over = false, end: (() => void) | undefined
    const stop = (e?: Error) => { if (over) return; over = true; end?.(); setTalking(false); if (e) onError(e) }
    void pass(microphone, (sound, rate) => void (over || api.androidHear(sound, rate).catch(stop))).then((done) => { if (over) done(); else end = done }, stop)
    return () => { over = true; end?.(); void api.androidHear().catch(() => {}) }
  }, [talking])
  const at = (e: PointerEvent | WheelEvent) => { const r = canvas.current!.getBoundingClientRect(); return { x: Math.min(.9999, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(.9999, Math.max(0, (e.clientY - r.top) / r.height)) } }
  /** Sends where the pointer is now once the phone has taken the last place, so as fast as it can and never late. */
  const follow = async () => {
    if (moving.current) return
    moving.current = true
    try { for (let to; (to = moved.current); ) { moved.current = undefined; await api.androidDo({ touch: 'move', ...to }) } } finally { moving.current = false }
  }
  const touch = (e: PointerEvent, kind: 'down' | 'move' | 'up' | 'cancel') => {
    if (kind === 'down') { if (e.button !== 0) return; pressed.current = true; (e.target as Element).setPointerCapture(e.pointerId) } else if (!pressed.current) return
    if (kind === 'move') { moved.current = at(e); void follow().catch(onError); return }
    if (kind === 'up' || kind === 'cancel') pressed.current = false
    moved.current = undefined
    void api.androidDo({ touch: kind, ...at(e) }).catch(onError)
  }
  useEffect(() => {
    const c = canvas.current!, wheel = (e: WheelEvent) => { e.preventDefault(); void api.androidDo({ scroll: Math.max(-3, Math.min(3, -e.deltaY / 100)), ...at(e) }).catch(onError) }
    c.addEventListener('wheel', wheel, { passive: false })
    return () => c.removeEventListener('wheel', wheel)
  }, [])
  useEffect(() => { if (!busy) return; const t = setTimeout(() => setBusy(undefined), 5000); return () => clearTimeout(t) }, [busy])
  const key = (code: number) => void api.androidDo({ key: code }).catch(onError)
  const onKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.metaKey || (e.ctrlKey && !e.altKey)) return
    if (KEYS[e.key]) { e.preventDefault(); e.stopPropagation(); key(KEYS[e.key]!) } else if (e.key.length === 1) { e.preventDefault(); void api.androidDo({ text: e.key }).catch(onError) }
  }
  const install = (file?: string) => void api.androidInstall(file).then((name) => setBusy(name && `Installed: ${name}`), onError)
  const put = (file?: string) => void api.androidPut(file).then((name) => setBusy(name && `In the downloads of the phone: ${name}`), onError)
  /** Apps are installed, anything else is copied. */
  const drop = async (files: File[]) => { for (const f of files) { const file = bridge.pathOf?.(f); if (file) await (/\.apk$/i.test(file) ? install : put)(file) } }
  const [spot, setSpot] = useState<{ x: number; y: number }>()
  useEffect(() => {
    if (!hand) return
    setSpot(hand)
    if (!hand.to) return
    const timer = setTimeout(() => setSpot(hand.to), 60)
    return () => clearTimeout(timer)
  }, [hand])
  return (
    <div className="android" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void drop([...e.dataTransfer.files]) }}>
      <div className="bar">
        <button className="icon" aria-label="Back" title="Back" onClick={() => key(4)}><ChevronLeft /></button>
        <button className="icon" aria-label="Home" title="Home" onClick={() => key(3)}><Circle /></button>
        <button className="icon" aria-label="Open apps" title="Open apps" onClick={() => key(187)}><Square /></button>
        <span className="grow" role="status" translate={installing || busy ? undefined : 'no'}>{installing ? `Installing ${installing}…` : busy ?? app}</span>
        <button className="icon" aria-label="Show the agent" title="Put a picture of it into the message" onClick={() => void api.androidShot().then(onMark, onError)}><Camera /></button>
        <button className="icon" aria-label="Install an app" title="Install an app from an APK file. It can be dropped here too." onClick={() => install()}><PackagePlus /></button>
        <button className="icon" aria-label="Sound of the phone" aria-pressed={settings.sound} title={settings.sound ? 'Mute the phone' : 'Hear the phone'} onClick={() => onSettings({ sound: !settings.sound })}>{settings.sound ? <Volume2 /> : <VolumeX />}</button>
        <button className="icon" aria-label="Speak to the phone" aria-pressed={talking} title={talking ? 'The phone hears you. Click to stop.' : 'Let the phone hear your microphone'} onClick={() => setTalking(!talking)}>{talking ? <Mic className="live" /> : <MicOff />}</button>
        <MenuButton icon={<MoreHorizontal />} className="icon" label="More for Android" title="More for Android" items={() => [
          { label: size && size.w > size.h ? 'Turn it upright' : 'Turn it on its side', run: () => void api.androidTurn().catch(onError) },
          { label: 'Volume up', run: () => key(24) }, { label: 'Volume down', run: () => key(25) }, { label: 'Lock or wake', run: () => key(26) },
          { label: 'Put a file on the phone', run: () => put() },
          { label: 'Terminal in the phone', run: onTerminal },
          '-',
          { label: 'Options', run: options },
          { label: 'Start again', note: outdated ? 'Brings the options you have changed' : undefined, run: () => void api.androidStop().then(() => api.androidStart()).catch(onError) },
          { label: 'Put away', run: () => void api.androidStop().catch(onError) },
          '-',
          { label: 'Reset the phone', bad: true, run: () => { if (confirm('Delete everything on this phone, and begin with a new one?')) void api.androidRemove('phone').then(() => api.androidStart()).catch(onError) } },
        ]} />
      </div>
      {wants && !installing && <ForArm wants={wants} onError={onError} />}
      <div className="android-stage">
        <div className="android-screen" style={size && { '--shape': size.w / size.h } as CSSProperties}>
          <canvas ref={canvas} tabIndex={0} aria-label="Screen of the phone" onKeyDown={onKey} onPaste={(e) => { const text = e.clipboardData.getData('text'); if (text) void api.androidDo({ text }).catch(onError) }}
            onPointerDown={(e) => { e.currentTarget.focus(); touch(e, 'down') }} onPointerMove={(e) => touch(e, 'move')} onPointerUp={(e) => touch(e, 'up')} onPointerCancel={(e) => touch(e, 'cancel')} />
          {!size && <LoaderCircle className="spin" />}
          {spot && <i key={hand?.to ? 'swipe' : `${spot.x} ${spot.y}`} className={`android-hand ${hand?.to ? 'swipe' : ''}`} style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }} />}
        </div>
      </div>
    </div>
  )
}

/** Plays sound as it comes, a little behind so that small gaps are not heard. Called without anything it ends. */
function speaker() {
  let ctx: AudioContext | undefined, next = 0
  return (data?: Uint8Array) => {
    if (!data) return void ctx?.close()
    const pairs = Math.floor(data.length / 4), from = new DataView(data.buffer, data.byteOffset, data.byteLength)
    if (!pairs) return
    ctx ??= new AudioContext({ sampleRate: 48_000 })
    const piece = ctx.createBuffer(2, pairs, 48_000), left = piece.getChannelData(0), right = piece.getChannelData(1)
    for (let i = 0; i < pairs; i++) { left[i] = from.getInt16(i * 4, true) / 32768; right[i] = from.getInt16(i * 4 + 2, true) / 32768 }
    // After a gap, or when it has fallen behind, it begins anew.
    if (next < ctx.currentTime || next > ctx.currentTime + .5) next = ctx.currentTime + .08
    const node = ctx.createBufferSource(); node.buffer = piece; node.connect(ctx.destination); node.start(next); next += piece.duration
  }
}
const join = (a: Uint8Array, b: Uint8Array) => { const all = new Uint8Array(a.length + b.length); all.set(a); all.set(b, a.length); return all }
/** The name of the kind of H.264, from the description that comes first. */
export function codecOf(data: Uint8Array): string {
  for (let i = 0; i + 6 < data.length; i++) if (!data[i] && !data[i + 1] && data[i + 2] === 1 && (data[i + 3]! & 31) === 7) return `avc1.${[...data.subarray(i + 4, i + 7)].map((x) => x.toString(16).padStart(2, '0')).join('')}`
  return 'avc1.42e01f'
}
