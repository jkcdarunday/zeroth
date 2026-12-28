import path from 'node:path'
import { locate } from './tools/paths'
import { exec, sandboxArgv, sandboxAvailable, sandboxEnv } from './tools/sandbox'

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** Has a LaTeX that is installed here make a PDF. It may read the project, and write nowhere but in a folder that goes away. */
export async function buildTex(workspace: string, folders: string[], file: string, signal: AbortSignal = AbortSignal.timeout(180_000)): Promise<Buffer> {
  const { abs, inside } = await locate(workspace, file, folders)
  if (!inside || !/\.tex$/i.test(abs)) throw new Error('Only .tex files of the project can be turned into a PDF.')
  const dir = path.dirname(abs), name = path.basename(abs), pdf = `"$d"/${quote(name.replace(/\.tex$/i, '.pdf'))}`
  const run = `d=$(mktemp -d); export HOME="$d" openout_any=p openin_any=r; cd ${quote(dir)} || exit 1
if command -v latexmk >/dev/null; then latexmk -pdf -interaction=nonstopmode -halt-on-error -no-shell-escape -outdir="$d" ./${quote(name)} >"$d/said" 2>&1
elif command -v tectonic >/dev/null; then tectonic --untrusted --only-cached --outdir "$d" ./${quote(name)} >"$d/said" 2>&1
elif command -v pdflatex >/dev/null; then for i in 1 2; do pdflatex -interaction=nonstopmode -halt-on-error -no-shell-escape -output-directory="$d" ./${quote(name)} >"$d/said" 2>&1; done
else echo zeroth:none; exit 1; fi
if [ -f ${pdf} ] && ! grep -q '^!' "$d/said"; then echo zeroth:pdf; base64 ${pdf}; else grep -A4 '^!\\|^error' "$d/said" | head -c 3000; [ -s "$d/said" ] || echo "It said nothing."; fi; rm -rf "$d"`
  const level = (await sandboxAvailable()) ? 'read-only' as const : 'none' as const
  const { output, timedOut } = await exec(sandboxArgv(level, workspace, run, folders), { cwd: dir, env: sandboxEnv(level), signal, timeoutMs: 170_000, maxBytes: 80e6 })
  if (timedOut) throw new Error('LaTeX did not finish in time.')
  if (output.includes('zeroth:none')) throw new Error('No LaTeX is installed on this computer. The text is shown without it.')
  const at = output.indexOf('zeroth:pdf\n')
  if (at < 0) throw new Error(output.trim() || 'LaTeX failed.')
  return Buffer.from(output.slice(at + 'zeroth:pdf\n'.length), 'base64')
}
