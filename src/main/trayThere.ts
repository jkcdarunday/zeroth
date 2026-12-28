import { Bus } from './dbus'

/** Whether an icon in the tray would be seen. On Linux not every desktop shows them, and a hidden window could not be brought back. */
export async function trayThere(platform = process.platform, open: () => Promise<Pick<Bus, 'call' | 'close'>> = () => Bus.open()): Promise<boolean> {
  if (platform !== 'linux') return true
  let bus: Pick<Bus, 'call' | 'close'> | undefined
  try {
    bus = await open()
    const [there] = await bus.call('org.kde.StatusNotifierWatcher', '/StatusNotifierWatcher', 'org.freedesktop.DBus.Properties', 'Get', 'ss', ['org.kde.StatusNotifierWatcher', 'IsStatusNotifierHostRegistered'], 1000)
    return (there?.value ?? there) === true
  } catch { return false } finally { bus?.close() }
}
