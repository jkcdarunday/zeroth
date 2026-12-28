import { type Session, type WebContents, type WebFrameMain, webContents } from 'electron'

type Kind = 'usb' | 'hid' | 'serial'
const NAMES: Record<Kind, string> = { usb: 'USB device', hid: 'input device', serial: 'serial port' }
const KINDS: readonly string[] = Object.keys(NAMES)

export interface DeviceDeps {
  /** Whether this is a tab that the user, and not the agent, is using. */
  usable(contents: WebContents): boolean
  ask(question: string, detail: string, choices: string[]): Promise<number | undefined>
}

/** Lets a page use a USB, HID or serial device that the user picks from a list. The agent can neither start nor answer this. */
export function offerDevices(ses: Session, deps: DeviceDeps) {
  ses.setPermissionCheckHandler((contents, permission) => KINDS.includes(permission) && !!contents && deps.usable(contents))
  const choose = async (kind: Kind, from: WebContents | WebFrameMain | null, list: { id: string; name: string }[]): Promise<string | undefined> => {
    const contents = from && ('mainFrame' in from ? from : webContents.fromFrame(from))
    if (!contents || !deps.usable(contents)) return undefined
    const few = list.slice(0, 8), site = new URL('origin' in from ? from.origin : contents.getURL()).host
    const at = await deps.ask(`${site} wants to use a ${NAMES[kind]}.`, few.length ? 'It can read from the one you pick and write to it, until its tab is closed.' : 'None that fits is connected.', few.map((d) => d.name))
    return at === undefined ? undefined : few[at]?.id
  }
  const numbers = (d: { vendorId: number; productId: number }) => `Device ${d.vendorId.toString(16)}:${d.productId.toString(16)}`
  ses.on('select-usb-device', (e, d, done) => {
    e.preventDefault()
    void choose('usb', d.frame, d.deviceList.map((x) => ({ id: x.deviceId, name: [x.manufacturerName, x.productName].filter(Boolean).join(' ') || numbers(x) }))).then((id) => done(id), () => done())
  })
  ses.on('select-hid-device', (e, d, done) => {
    e.preventDefault()
    void choose('hid', d.frame, d.deviceList.map((x) => ({ id: x.deviceId, name: x.name || numbers(x) }))).then((id) => done(id), () => done())
  })
  ses.on('select-serial-port', (e, ports, contents, done) => {
    e.preventDefault()
    void choose('serial', contents, ports.map((x) => ({ id: x.portId, name: x.displayName || x.portName }))).then((id) => done(id ?? ''), () => done(''))
  })
}
