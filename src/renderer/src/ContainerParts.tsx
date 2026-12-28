import { Box, Globe, RotateCcw, Settings2, SquareTerminal, Square, Play, Laptop } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ContainerChoice, Thread } from '../../shared/types'
import { api, bridge } from './api'
import { Button } from './Button'
import { MenuButton } from './Menu'
import { Pick, Row, Switch, Text } from './SettingsParts'

/** Without versions, so that the list does not grow old. */
const IMAGES = [
  { value: 'node:lts', label: 'Node.js' }, { value: 'python:3', label: 'Python' }, { value: 'golang:latest', label: 'Go' }, { value: 'rust:latest', label: 'Rust' },
  { value: 'gcc:latest', label: 'C and C++' }, { value: 'debian:stable', label: 'Plain Linux (Debian)' },
]
type State = Awaited<ReturnType<typeof api.containerState>>
const fileName = (image: string) => (image.startsWith('./') ? image.split('/').pop()! : image)

/** What the container of a project or a separate copy is doing. */
function useContainer(project: string, thread?: string, on = true) {
  const [state, setState] = useState<State>(), [again, setAgain] = useState(0)
  useEffect(() => {
    if (!on) return setState(undefined)
    let live = true
    const look = () => void api.containerState(project, thread).then((s) => { if (live) setState((was) => ({ ...s, note: s.note ?? (s.state === 'none' ? was?.note : undefined) })) }, () => {})
    // While a path is typed, it changes with every key.
    const timer = setTimeout(look, 150)
    const off = bridge.onEvent((e) => { if (e.type === 'container') { if (e.note && e.state === 'none') setState((was) => was && { ...was, note: e.note }); look() } })
    return () => { live = false; clearTimeout(timer); off() }
  }, [project, thread, on, again])
  return [state, () => setAgain((n) => n + 1)] as const
}
const WORDS = { none: 'Not made yet', making: 'Being made', running: 'Running', stopped: 'Stopped' }

/** Where commands of a project run. */
export function ContainerRows({ value, project, onChange }: { value: ContainerChoice; /** Missing while it is not known yet. */ project?: string; onChange(p: ContainerChoice): void }) {
  const [state] = useContainer(project ?? '/', undefined, true), kind = !value.container ? 'here' : value.containerKeeps ? 'keeps' : 'each', none = state && !state.program
  const files = state?.files ?? [], own = value.container?.startsWith('./') ? value.container : undefined, file = files.find((f) => f.file === own)
  const to = (k: string) => onChange(k === 'here' ? { container: undefined, containerKeeps: undefined } : { container: k === 'each' && (own || !value.container) ? IMAGES.find((i) => i.value === state?.suggest)?.value ?? 'debian:stable' : value.container || state?.suggest || 'debian:stable', containerKeeps: k === 'keeps' || undefined })
  return (
    <>
      <Row label="Commands run" bad={none && kind !== 'here'} note={none ? 'A container needs Podman or Docker, and neither is installed here.' : { here: 'In the sandbox, with the programs of this computer', keeps: 'They reach the project and nothing else here. What is installed in the container stays.', each: 'They reach the project and nothing else here. What is installed is gone after each command.' }[kind]}>
        <Pick value={kind} disabled={none && kind === 'here'} options={[['here', 'On this computer'], ['keeps', 'In a container of the project'], ['each', 'In a new container each time']]} onChange={to} /></Row>
      {kind !== 'here' && <Row label="Made from" bad={!!file?.problem || (!!own && !!state && !file)} note={file?.problem ?? (own ? !state || file ? file?.skips.length ? <>Not taken over, to keep this computer out of reach: <span translate="no">{file.skips.join(', ')}</span></> : 'A file of the project. Start afresh after changing it.' : 'This file is not in the project.' : 'Pick one or type the name of any image')}><Text value={value.container ?? ''} choices={kind === 'keeps' ? [...files.map((f) => ({ value: f.file, label: 'From the project' })), ...IMAGES] : IMAGES} placeholder="node:lts" onChange={(container) => onChange({ container: container.trim() || undefined })} /></Row>}
      {kind === 'keeps' && <Row label="Internet" note="Needed to install things. Commands could also send files of the project somewhere."><Switch on={!value.containerOffline} onChange={(on) => onChange({ containerOffline: !on || undefined })} /></Row>}
    </>
  )
}

/** For the settings: the same, with what is there now. */
export function ContainerSettings({ value, project, onChange, onError }: { value: ContainerChoice; project: string; onChange(p: ContainerChoice): void; onError(e: unknown): void }) {
  const keeps = !!value.container && !!value.containerKeeps, [state] = useContainer(project, undefined, keeps)
  const act = (what: Parameters<typeof api.containerAct>[1]) => void api.containerAct(project, what).catch(onError)
  return (
    <>
      <ContainerRows value={value} project={project} onChange={onChange} />
      {keeps && <Row below label="Setup of the container" note="Runs once when it is made. A change makes it afresh."><Text lines={2} value={value.containerSetup ?? ''} placeholder="apt-get update && apt-get install -y postgresql" onChange={(t) => onChange({ containerSetup: t.trim() || undefined })} /></Row>}
      {keeps && state?.program && <Row label="The container" bad={state.state === 'none' && !!state.note} note={state.note ?? 'Separate copies of the project have their own'}>
        <span className={`state ${state.state === 'running' ? 'on' : ''}`}>{WORDS[state.state]}</span>
        {state.state === 'running' ? <Button type="button" onClick={() => act('stop')}>Stop</Button> : <Button type="button" disabled={state.state === 'making'} onClick={() => act('start')}>Start</Button>}
        {(state.state === 'running' || state.state === 'stopped') && <Button type="button" kind="danger" title="Throws away what was installed in it. The files of the project stay." onClick={() => confirm('Throw away what was installed in the container and make it again? The files of the project stay.') && act('again')}>Start afresh</Button>}
      </Row>}
    </>
  )
}

/** At the top of a thread whose commands run in a container. */
export function ContainerTag({ thread, image, busy, onVisit, onTerminal, onSettings, onError }: { thread: Thread; image: string; /** Changes when the agent stops, which may have started a server. */ busy: boolean; onVisit(url: string): void; onTerminal(outside: boolean): void; onSettings(): void; onError(e: unknown): void }) {
  const [state, look] = useContainer(thread.project, thread.id), now = state?.state ?? 'none', act = (what: Parameters<typeof api.containerAct>[1]) => void api.containerAct(thread.project, what, thread.id).catch(onError)
  useEffect(look, [busy])
  return (
    <span className="holder" onPointerEnter={look} onFocus={look}><MenuButton icon={<Box />} className={`tag container ${now === 'running' ? 'on' : ''}`} label="Container" title={state?.note ?? `Commands run in a container of ${image}. ${WORDS[now]}.`} items={() => [
      { title: WORDS[now] },
      ...(state?.ports ?? []).slice(0, 8).map((p) => ({ label: `localhost:${p}`, own: true, icon: <Globe />, run: () => onVisit(`http://localhost:${p}`) })),
      !!state?.ports?.length && '-',
      { label: 'Open a terminal in it', icon: <SquareTerminal />, run: () => onTerminal(false) },
      { label: 'Open a terminal on this computer', icon: <Laptop />, run: () => onTerminal(true) },
      '-',
      now === 'running' ? { label: 'Stop', icon: <Square />, run: () => act('stop') } : { label: 'Start', icon: <Play />, off: now === 'making', run: () => act('start') },
      { label: 'Start afresh', note: 'Throws away what was installed in it', icon: <RotateCcw />, bad: true, off: now === 'none' || now === 'making', run: () => { if (confirm('Throw away what was installed in the container and make it again? The files of the project stay.')) act('again') } },
      { label: 'Container settings', icon: <Settings2 />, run: onSettings },
    ]}><span translate={now === 'making' ? undefined : 'no'}>{now === 'making' ? 'Making the container…' : fileName(image)}</span></MenuButton></span>
  )
}
