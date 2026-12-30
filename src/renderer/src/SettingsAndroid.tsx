import { useEffect, useState } from 'react'
import { type AndroidSettings, type AndroidState, type AndroidSystem, SCREENS } from '../../shared/android'
import { Num, type PageProps, Pick, Row, Section, Switch, Text } from './SettingsParts'
import { api, bridge } from './api'
import { Button } from './Button'

const LANGUAGES = [['en-US', 'English'], ['de-DE', 'Deutsch'], ['fr-FR', 'Français'], ['es-ES', 'Español'], ['pt-BR', 'Português'], ['ja-JP', '日本語'], ['ko-KR', '한국어'], ['zh-CN', '简体中文'], ['ar-EG', 'العربية'], ['hi-IN', 'हिन्दी']].map(([value, label]) => ({ value: value!, label: label! }))
const gb = (n: number) => `${(n / 1e9).toFixed(1)} GB`

/** The phone of the side panel. */
export function AndroidPage({ draft, set }: PageProps) {
  const [state, setState] = useState<AndroidState>(), [systems, setSystems] = useState<AndroidSystem[]>(), [problem, setProblem] = useState<string>(), [busy, setBusy] = useState(false)
  const a = draft.android, put = (p: Partial<AndroidSettings>) => { setProblem(undefined); set({ android: { ...a, ...p } }) }
  const fail = (e: Error) => setProblem(e.message), read = () => void api.androidSystems().then(setSystems, () => setSystems([]))
  useEffect(() => { void api.androidState().then(setState, () => {}); return bridge.onEvent((e) => { if (e.type === 'android') setState(e.state) }) }, [])
  useEffect(read, [state?.ready, a.sdk])
  const now = systems?.find((x) => x.id === a.system) ?? (a.system ? undefined : systems?.find((x) => x.here)), up = state?.phase === 'on' || state?.phase === 'starting'
  const remove = (what: 'phone' | 'system' | 'all', ask: string) => { if (confirm(ask)) { setProblem(undefined); void api.androidRemove(what).then(() => {
    // Another one that is here is used then, instead of offering to fetch the same again.
    if (what === 'system' && a.system) put({ system: '' })
    read()
  }, fail) } }
  const again = () => { setBusy(true); setProblem(undefined); void api.androidStop().then(() => api.androidStart()).catch(fail).finally(() => setBusy(false)) }
  const place = !a.location.trim() || /^\s*-?\d+(\.\d+)?\s*[,; ]\s*-?\d+(\.\d+)?\s*$/.test(a.location)
  return (
    <>
      {state?.problem && <div className="warning"><p>{state.problem.text}</p></div>}
      {problem && <div className="warning" role="alert"><p>{problem}</p></div>}
      {state?.outdated && up && <div className="notice"><span>Some of what you changed needs a new start of the phone. What is on it stays.</span><Button type="button" disabled={busy} onClick={again}>{busy ? 'Starting…' : 'Start it again'}</Button></div>}
      <Section title="The agent">
        <Row label="Let the agent use the phone" note="It asks before it uses an app for the first time in a thread, and before it installs one"><Switch on={!!a.on} disabled={!state?.ready} onChange={(on) => put({ on })} /></Row>
        <Row label="Shell of the phone" note="For testing apps. A shell reaches every app on the phone, so it asks for that separately in each thread."><Switch on={a.shell} onChange={(shell) => put({ shell })} /></Row>
      </Section>
      <Section title="The phone" note="Each version of Android has a phone of its own, with its own apps and files">
        <Row label="Version of Android" note={now?.here === false ? `Not here yet: ${gb(now.bytes ?? 0)} to fetch. The side panel of a thread does that, under Android.` : `Google services and Google Play are needed by some apps. The plain one is smaller and has neither.${systems?.some((x) => x.arm) ? ' Many APK files are made for ARM phones, and only the versions marked so run them.' : ''}`}>
          <Pick value={a.system} options={[['', now && !a.system ? `Best that is here: ${now.name}` : 'Best that is here'], ...(systems ?? []).map((x): [string, string] => [x.id, [x.name, x.arm && 'runs ARM apps', !x.here && `${gb(x.bytes!)} to fetch`].filter(Boolean).join(', ')]), ...(a.system && systems && !now ? [[a.system, a.system] as [string, string]] : [])]} onChange={(system) => put({ system })} /></Row>
        <Row label="Screen" note="Small ones are the easiest for models to read and the quickest to draw"><Pick value={a.screen} options={{ small: 'Small phone', phone: 'Phone', big: 'Large phone', fold: 'Foldable, open', tablet: 'Tablet', own: 'Own size' }} onChange={(screen: AndroidSettings['screen']) => put({ screen, ...(screen === 'own' && a.screen !== 'own' && { width: SCREENS[a.screen][0], height: SCREENS[a.screen][1], density: SCREENS[a.screen][2] }) })} /></Row>
        {a.screen === 'own' && <Row label="Size and density" note="Pixels across, pixels down, and dots per inch"><Num label="Pixels across" value={a.width} min={320} max={4096} onChange={(width) => put({ width })} /><Num label="Pixels down" value={a.height} min={320} max={4096} onChange={(height) => put({ height })} /><Num label="Dots per inch" value={a.density} min={120} max={640} onChange={(density) => put({ density })} /></Row>}
        <Row label="Language of the phone" note="Such as de-DE. Empty leaves it as it is."><Text value={a.language} placeholder="en-US" choices={LANGUAGES} onChange={(language) => put({ language: language.trim() })} /></Row>
        <Row label="Location" bad={!place} note={place ? 'Latitude and longitude that apps are told' : 'Write two numbers, such as 52.52, 13.40'}><Text value={a.location} placeholder="52.52, 13.40" onChange={(location) => put({ location })} /></Row>
        <Row label="Network" note="To see how apps do on a bad line. The slow ones need Android 13 or later."><Pick value={a.network} options={{ full: 'As fast as this computer', slow: 'Slow, about 80 KB a second', worst: 'Very slow, about 40 KB a second', off: 'None, flight mode' }} onChange={(network: AndroidSettings['network']) => put({ network })} /></Row>
        <Row label="Animations" note="Without them the agent gets on faster"><Switch on={a.animations} onChange={(animations) => put({ animations })} /></Row>
      </Section>
      <Section title="Camera and sound">
        <Row label="Camera" note="The camera of this computer is seen by every app on the phone that may use its camera"><Pick value={a.camera} options={{ 'made-up': 'A made-up picture', webcam: 'The camera of this computer', none: 'None' }} onChange={(camera: AndroidSettings['camera']) => put({ camera })} /></Row>
        <Row label="Hear the phone" note="While you look at it in the side panel. Needs Android 11 or later."><Switch on={a.sound} onChange={(sound) => put({ sound })} /></Row>
      </Section>
      <Section title="How it runs">
        <Row label="Put it away after" note="Minutes without use. What is open is kept, and is back within seconds. 0 leaves it running."><Num value={a.idle} min={0} max={600} onChange={(idle) => put({ idle })} /></Row>
        <Row label="Continue where it was" note="Off, it starts afresh each time. Apps and files stay either way."><Switch on={a.resume} onChange={(resume) => put({ resume })} /></Row>
        <Row label="Memory of the phone" note="In MB. The program itself takes about 1.5 GB more."><Num value={a.memory} min={1536} max={16384} onChange={(memory) => put({ memory })} /></Row>
        <Row label="Processor cores" note="0 takes half of those here, up to 4"><Num value={a.cores} min={0} max={32} onChange={(cores) => put({ cores })} /></Row>
        <Row label="Storage" note="In GB, for new phones. One that exists keeps its size until it is reset."><Num value={a.storage} min={4} max={256} onChange={(storage) => put({ storage })} /></Row>
        <Row label="Drawn by" note="Try the other one when the picture is slow or wrong"><Pick value={a.graphics} options={{ auto: 'As the emulator likes', host: 'The graphics card', software: 'The processor' }} onChange={(graphics: AndroidSettings['graphics']) => put({ graphics })} /></Row>
        <Row label="Live picture" note="More than 60 fps needs a screen as fast as that, a graphics card, and a new start of the phone"><Pick value={a.video} label="Quality of the live picture" options={{ low: 'Small', normal: 'Normal', high: 'Sharp' }} onChange={(video: AndroidSettings['video']) => put({ video })} /><Pick value={a.fps} label="Frame rate" options={[[15, '15 fps'], [30, '30 fps'], [60, '60 fps'], [120, '120 fps'], [144, '144 fps']]} onChange={(fps) => put({ fps })} /></Row>
        <Row label="Own Android SDK" note="Its folder, if Zeroth does not find it. It is only read."><Text value={a.sdk} placeholder="~/Android/Sdk" onChange={(sdk) => put({ sdk: sdk.trim() })} /></Row>
        <Row below label="More arguments for the emulator" note="As in a terminal, such as -http-proxy or -dns-server"><Text value={a.args} placeholder="-dns-server 9.9.9.9" onChange={(args) => put({ args })} /></Row>
      </Section>
      {state?.ready && <Section title="Remove"><Row label="Reset or remove" note={state.kit!.own ? state.kit!.image : 'The Android SDK that it uses was here before and stays'}>
        <Button type="button" onClick={() => remove('phone', 'Delete everything on this phone, and begin with a new one?')}>Reset the phone</Button>
        {state.kit!.own && <><Button type="button" onClick={() => remove('system', 'Delete this version of Android and its phone?')}>Remove this version</Button><Button type="button" onClick={() => remove('all', 'Delete all phones, and everything that was fetched from Google?')}>Remove Android</Button></>}
      </Row></Section>}
    </>
  )
}
