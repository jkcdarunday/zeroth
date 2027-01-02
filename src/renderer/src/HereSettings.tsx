import { useState } from 'react'
import { VERSION } from '../../shared/version'
import { Button } from './Button'
import { type Here, setHere, useHere } from './here'
import { byTouch, inApp, phoneApp } from './phoneApp'
import { Pick, Row, Sheet, Switch } from './SettingsParts'
import { StatisticsPage } from './StatisticsPage'
import { notifies, switchNotifies } from './webBridge'
import type { Settings } from '../../shared/types'

const SIZES: [number, string][] = [[80, 'Very small'], [90, 'Small'], [100, 'Normal'], [115, 'Large'], [130, 'Very large']]
const THEMES: [Here['theme'], string][] = [['computer', 'As on the computer'], ['light', 'Light'], ['dark', 'Dark']]

/** The settings of a phone, tablet or browser for itself. Those of Zeroth are on the computer. */
export function HereSettings({ line, onClose, onError }: { line: Settings['statusLine']; onClose(): void; onError(e: unknown): void }) {
  const own = useHere(), [app, setApp] = useState(phoneApp.state), [on, setOn] = useState(() => (inApp ? !!app.notify : notifies())), able = inApp || ('Notification' in window && !!navigator.serviceWorker)
  return <Sheet title="Settings of this device" note="They hold only here. All others are in the settings of Zeroth on your computer." onClose={onClose}>
    {/* A browser with a mouse has its own zoom for that. */}
    {byTouch() && <Row label="Text size"><Pick value={own.text} options={SIZES} onChange={(text) => setHere({ text })} /></Row>}
    <Row label="Colours"><Pick value={own.theme} options={THEMES} onChange={(theme) => setHere({ theme })} /></Row>
    <Row label="Status line" note="Below the message box. The button at its end chooses what it shows."><Switch on={line.on} onChange={(on) => setHere({ line: { ...line, on } })} /></Row>
    {byTouch() && <Row label="Enter sends the message" note="For a keyboard with keys. Shift and Enter then makes a new line."><Switch on={own.enter} onChange={(enter) => setHere({ enter })} /></Row>}
    <Row label="Notifications" note={able ? 'When a thread is finished or needs you, and you are not at the computer.' : 'They need https, see Settings, Connections on the computer.'}>
      <Switch on={on} disabled={!able} onChange={(want) => (inApp ? setOn(!!phoneApp.notify(want).notify) : void switchNotifies(want).then(setOn).catch(onError))} /></Row>
    {inApp && <Row label="Your computers" note={app.name && `Connected to ${app.name}.`}><Button type="button" onClick={() => { phoneApp.computers(); setApp(phoneApp.state()) }}>Choose or add</Button></Row>}
    <Row label="What this device may do" note={`Chosen on the computer, in Settings, Connections. It runs Zeroth ${VERSION}.`} />
  </Sheet>
}

/** The statistics of the computer, to look at. */
export const UsageHere = ({ settings, onClose }: { settings: Settings; onClose(): void }) => <Sheet title="Statistics" note="How much your models have worked" onClose={onClose}><StatisticsPage draft={settings} /></Sheet>
