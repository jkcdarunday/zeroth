import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** One folder for everything that a run of tests leaves in the temporary one, so that it goes also when a test fails. */
export default function tidy() {
  const usual = process.env.TMPDIR, own = mkdtempSync(path.join(tmpdir(), 't-'))
  process.env.TMPDIR = own
  return () => { if (usual === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = usual; rmSync(own, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
}
