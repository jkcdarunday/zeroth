export interface AndroidState {
  /** Everything it needs is on this computer. */
  ready: boolean
  /** Made by Zeroth, or an Android SDK that was there already. */
  kit?: { own: boolean; folder: string; image: string }
  /** What has to be done first, such as switching on virtualization. */
  problem?: { text: string; /** A command that does it. */ command?: string }
  /** While it is being fetched. */
  setup?: { what: string; done: number; total: number }
  error?: string
  phase: 'off' | 'starting' | 'on' | 'stopping'
  /** Something was chosen that only a new start brings. */
  outdated?: boolean
  /** The app in front. */
  app?: string
  /** An app that is being installed. */
  installing?: string
  /** One that this version of Android cannot run, and the version that can. */
  wants?: { file: string; system: AndroidSystem }
}
/** What fetching it means, to be agreed to. */
export interface AndroidOffer { bytes: number; disk: number; image: string; licence: string; /** The emulator is here already, so only a system is missing. */ more: boolean; /** It runs apps made for ARM too. */ arm: boolean }
/** A version of Android, with or without Google's apps. */
export interface AndroidSystem { id: string; name: string; /** To fetch it. */ bytes?: number; here: boolean; /** Fetched by Zeroth, so it can delete it. */ own: boolean; /** Translates apps made for ARM phones, which others refuse. */ arm: boolean }
export const SCREENS = { small: [720, 1280, 280], phone: [1080, 2400, 420], big: [1440, 3120, 560], fold: [2076, 2152, 390], tablet: [1600, 2560, 320] } as const
export interface AndroidSettings {
  /** Whether agents may use it; undecided until it is first started. */
  on?: boolean
  /** Minutes until it is put away; 0 never does. */
  idle: number
  /** Folder of a system below an SDK, or nothing for the best one that is here. */
  system: string
  /** An Android SDK of the user's in an unusual place. */
  sdk: string
  screen: keyof typeof SCREENS | 'own'; width: number; height: number; density: number
  /** MB, processor cores (0 decides itself), and GB of storage of a new phone. */
  memory: number; cores: number; storage: number
  graphics: 'auto' | 'host' | 'software'
  camera: 'made-up' | 'webcam' | 'none'
  /** Its sound, played by the side panel while the phone is seen there. */
  sound: boolean
  /** Whether agents get its shell, which goes around the questions for single apps. */
  shell: boolean
  /** Continue where it was; otherwise it starts afresh, with the same apps and files. */
  resume: boolean
  /** Such as de-DE; nothing leaves the choice to the phone. */
  language: string
  /** Latitude and longitude, as "52.5, 13.4". */
  location: string
  /** Slow is about 80 KB a second as measured, worst about 40. */
  network: 'full' | 'slow' | 'worst' | 'off'
  animations: boolean
  /** The live picture in the side panel. Above 60, Android also draws that often. */
  fps: number; video: 'low' | 'normal' | 'high'
  /** More arguments for the emulator. */
  args: string
}
/** Where the agent touches, as shares of the screen. */
export interface AndroidHand { x: number; y: number; to?: { x: number; y: number } }
/** A piece of the picture, as H.264. */
export interface AndroidFrame { /** Not a picture but sound: 48,000 pairs of 16 bit each second. */ sound?: boolean; config?: boolean; key?: boolean; /** Not compressed: four bytes for each point, and the quarter turns that Android has given its screen since. No size means that the screen is off. */ raw?: { width: number; height: number; turned: number }; at: number; data: Uint8Array }
