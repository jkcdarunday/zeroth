import { cli } from './cli'
import { serveRemote, stay } from './remote'

// One file for several uses, because it is what gets copied to other machines.
if (process.argv[2] === '--stay') stay().catch((e: Error) => { console.error(e.message); process.exit(1) })
else if (process.argv.length > 2) void cli(process.argv.slice(2)).then((code) => process.exit(code))
else void serveRemote()
