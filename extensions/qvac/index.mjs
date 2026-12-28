import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { subscribe } from 'node:diagnostics_channel'
import { rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

// The SDK starts a worker process on first use, so it is loaded only when a model is needed.
let sdk
const qvac = () => (sdk ??= import('@qvac/sdk'))

// The worker keeps its model in memory when the program that started it is gone, so it is ended from here. What a crash leaves
// behind is found through a note with both process numbers, at the next start.
const here = import.meta.dirname, mark = (pid) => path.join(here, `worker-${pid}.json`)
subscribe('child_process', ({ process: child }) => child.once('spawn', () => {
  if (!child.spawnargs.some((a) => a.includes('bare-sidecar'))) return
  const forget = () => rmSync(mark(child.pid), { force: true }), end = () => { child.kill('SIGKILL'); forget() }
  try { writeFileSync(mark(child.pid), JSON.stringify({ worker: child.pid, owner: process.pid })) } catch { /* the folder may be read-only */ }
  process.once('exit', end)
  child.once('exit', () => { process.off('exit', end); forget() })
}))
const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
const commandOf = (pid) => new Promise((done) => (process.platform === 'win32'
  ? execFile('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true }, (e, out) => done(e ? '' : out))
  : execFile('ps', ['-p', String(pid), '-o', 'command='], (e, out) => done(e ? '' : out))))
async function clearUp() {
  for (const f of (await readdir(here)).filter((n) => /^worker-\d+\.json$/.test(n))) {
    const { worker, owner } = JSON.parse(await readFile(path.join(here, f), 'utf8'))
    if (alive(owner)) continue
    // The number may belong to another program by now.
    if (alive(worker) && /(bare-sidecar.*|^"?)\bbare(\.exe)?\b/.test(await commandOf(worker))) process.kill(worker, 'SIGKILL')
    await rm(path.join(here, f), { force: true })
  }
}
void clearUp().catch((e) => console.error('qvac: could not clear up', e))

/** A file, an address, or a name from QVAC's model list. */
const source = async (s) => (/^(\/|[A-Za-z]:\\|https?:|hf:)/.test(s) ? s : ((await qvac())[s] ?? s))

/** Good ones from the SDK's list, which has more. They are downloaded on first use. */
export const MODELS = [
  ['QWEN3_600M_INST_Q4', 'Qwen 3 0.6B, 0.4 GB, only for trying it out'], ['QWEN3_5_2B_MULTIMODAL_Q4_K_M', 'Qwen 3.5 2B, 1.3 GB, sees pictures'], ['QWEN3_5_4B_MULTIMODAL_Q4_K_M', 'Qwen 3.5 4B, 2.7 GB, sees pictures'],
  ['QWEN3_5_9B_MULTIMODAL_Q4_K_M', 'Qwen 3.5 9B, 5.7 GB, sees pictures'], ['GEMMA4_4B_MULTIMODAL_Q4_K_M', 'Gemma 4 E4B, 5.4 GB, sees pictures'], ['GPT_OSS_20B_INST_Q4_K_M', 'gpt-oss 20B, 11.6 GB'],
  ['QWEN3_8_27B_MULTIMODAL_UD_Q4_K_XL', 'Qwen 3.8 27B, 17.9 GB, sees pictures'], ['QWEN3_6_35B_A3B_MULTIMODAL_Q4_K_M', 'Qwen 3.6 35B A3B, 22 GB, sees pictures'],
]
/** Suggested as well where there is room for them. */
export const LARGE = ['QWEN4_35B_A3B_MULTIMODAL_UD_Q4_K_M_SHARD', 'GPT_OSS_120B_INST_Q4_K_M_SHARD']
/** What a name in the SDK's list ends with: how far the file is shrunk, and whether it comes in parts. */
const QUANT = /[-_.]((?:UD-|AD-)?(?:I?Q\d\w*|PT?Q\d\w*|TQ\d\w*|BF16|F16|NVFP4|MXFP4))$/i
/** The image part that belongs to a model from the SDK's list. */
export const partner = (sdk, name) => {
  if (!/_MULTIMODAL/.test(name)) return undefined
  const stem = name.replace(/_SHARD$/, '').replace(/_(UD_|AD_)?(I?Q\d\w*|PT?Q\d\w*|BF16|F16|NVFP4|MXFP4)$/, '')
  for (const quant of ['F16', 'BF16', 'Q8_0', 'Q4_K']) for (const from of ['', 'UNSLOTH_']) { const v = sdk[`MMPROJ_${from}${stem}_${quant}`]; if (v?.src) return v }
}
const CASE = { medpsy: 'MedPsy', visionpsy: 'VisionPsy', botpsy: 'BotPsy', gemma: 'Gemma', medgemma: 'MedGemma', salamandrata: 'SalamandraTA', smollm2: 'SmolLM2', nano: 'Nano', flash: 'Flash', unlimited: 'Unlimited', ocr: 'OCR', dolphin: 'Dolphin', mixtral: 'Mixtral' }
/** The SDK's names are for programs, so the ones shown come from the names of the files. */
export const titleFrom = (v) => {
  if (/^QVAC_QWEN3_5_9B_TOOL/.test(v.name)) return 'Qwen 3.5 9B Tool Calling'
  if (/^LLAMA_TOOL_CALLING_1B/.test(v.name)) return 'Llama 3.2 1B Tool Calling'
  const file = v.modelId.split('/').pop().replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/, '').replace(/-imat$/i, '').replace(QUANT, '').replace(/-BF16$/, '')
  return file.replace(/^(google|Kwaipilot)_|-ocr-soup$|-dop$|-(Dev|1214)$/g, '').replace(/[-_](it|instruct|inst)$/i, '').replace(/^gpt-oss/, 'gpt\u2011oss').replace(/[-_]+/g, ' ')
    .replace(/\b([EA]?\d+(?:\.\d+)?(?:x\d+)?)([bm])\b/gi, (_, n, u) => n + u.toUpperCase()).replace(/^Qwen(\d(?:\.\d)?)/, 'Qwen $1 ').replace(/ {2,}/g, ' ')
    .split(' ').map((w) => CASE[w] ?? w).join(' ').replace('\u2011', '-')
}
/** What a model is for, in words. */
export const kindOf = (v, sees) => {
  const n = v.name, kind = (tag, about) => ({ tags: [tag, ...(sees && tag !== 'Text in pictures' ? ['Pictures'] : [])], about })
  if (/MEDICAL|MEDGEMMA/.test(n)) return kind('Medicine', 'Answers medical questions')
  if (/AFRICAN|AFRISLM/.test(n)) return kind('Translation', 'Translates African languages')
  if (/SALAMANDRATA/.test(n)) return kind('Translation', 'Translates European languages')
  if (/^OCR_/.test(n)) return kind('Text in pictures', 'Reads the text in pictures and scans')
  if (/^MOE_35B/.test(n)) return kind('Programming', 'Made for programming')
  if (/TOOL_CALLING/.test(n)) return kind('Programming', 'Trained to use tools')
  return kind('All-round', v.expectedSize < 1.2e9 ? 'Small and quick, for simple tasks' : /_A\d+B_/.test(n) ? 'All-round, and quick for its size' : 'All-round')
}
/** Helpers of other models, parts of files, and models that only go on with a text. */
export const NO_CHAT = /^MMPROJ_|DFLASH|DSPARK|_MTP_|_TENSORS$|LORA|DRAFT|^BITNET|AMPHION/

export default {
  apiVersion: 1,
  id: 'qvac',
  name: 'QVAC',
  options: [
    // Without a usual one, since that would look ready to use before it is downloaded.
    { key: 'model', label: 'Model', type: 'text', placeholder: 'A GGUF file, an address, or a QVAC model name; several with commas', choices: MODELS.map(([value, label]) => ({ value, label })) },
    { key: 'projection', label: 'Image part of the model (mmproj)', type: 'text', placeholder: 'Only needed for files of your own' },
    { key: 'context', label: 'Context size (tokens)', type: 'number', default: 32768 },
    { key: 'idle', label: 'Free the memory after', type: 'number', default: 15, note: 'Minutes without a request; 0 is never' },
    { key: 'cache', label: 'Keep read conversations on disk, for faster answers', type: 'boolean', default: true },
  ],

  create(options, host) {
    const names = String(options.model || '').split(',').map((s) => s.trim()).filter(Boolean), ctxSize = Number(options.context) || 32768
    const own = String(options.projection || '').trim(), eyes = (name) => own || (/_MULTIMODAL/.test(name) && !/^SWIFT/.test(name))
    const keys = new Set()
    /** Only one model is in memory at a time. */
    let held, images
    /** Models whose template knows no levels of thinking, only on and off. */
    const plain = new Set()

    const start = (name, tell) => {
      const loading = (async () => {
        const sdk = await qvac(), { loadModel } = sdk, sees = own ? await source(own) : partner(sdk, name)
        return loadModel({
          modelSrc: await source(name), modelType: 'llm', onProgress: (p) => tell(p),
          modelConfig: { ctxSize, tools: true, ...(sees ? { projectionModelSrc: sees } : {}) },
        })
      })()
      const mine = { name, loading: loading.catch((e) => {
        if (held === mine) held = undefined
        const all = [e, e?.cause, e?.cause?.cause].map((x) => x?.message ?? '').join(' ')
        if (/no prebuilt runtime/.test(all)) throw new Error('Part of QVAC is missing. Remove it in Settings, Models, and install it again.')
        throw e
      }) }
      return mine
    }
    /** Requests under way, and the clock that runs while there are none. */
    let working = 0, clock
    const minutes = Number(options.idle ?? 15)
    const rest = () => { clearTimeout(clock); if (minutes > 0 && !working && held) { clock = setTimeout(() => { if (!working) void drop() }, minutes * 60_000); clock.unref?.() } }
    const drop = async () => {
      clearTimeout(clock)
      const id = await held?.loading.catch(() => undefined)
      held = undefined
      if (!id) return
      const { unloadModel, deleteCache } = await qvac()
      for (const kvCacheKey of keys) await deleteCache({ kvCacheKey }).catch(() => {})
      keys.clear()
      await unloadModel({ modelId: id, clearStorage: false }).catch(() => {})
    }
    /** Loads the model, and says how far its download is. */
    async function* ready(model, signal) {
      const name = names.find((n) => path.basename(n) === model) ?? names[0]
      if (!name) throw new Error('Choose a model for QVAC in Settings, Models.')
      // The model and its image part come at the same time.
      const parts = new Map()
      let wake = () => {}
      if (held?.name !== name) { await drop(); held = start(name, (p) => { parts.set(p.downloadKey, p); wake() }) }
      let id, failed, ended = false
      const end = held.loading.then((x) => { id = x; if (held) held.id = x }, (e) => { failed = e }).then(() => { ended = true; wake() })
      const stop = () => wake()
      signal.addEventListener('abort', stop, { once: true })
      try {
        while (!ended) {
          await Promise.race([end, new Promise((r) => { wake = r })])
          signal.throwIfAborted()
          const all = [...parts.values()], done = all.reduce((n, p) => n + p.downloaded, 0), total = all.reduce((n, p) => n + p.total, 0)
          if (done < total) yield { type: 'progress', what: 'download', done, total }
        }
      } finally { signal.removeEventListener('abort', stop) }
      if (failed) throw failed
      if (parts.size) yield { type: 'progress', done: 0, total: 0 }
      return id
    }

    /** The SDK takes pictures as files. The same picture keeps its name, so that cached prompts stay valid. */
    const save = async (img) => {
      images ??= mkdtemp(path.join(tmpdir(), 'zeroth-qvac-'))
      const file = path.join(await images, `${createHash('sha256').update(img.base64).digest('hex').slice(0, 32)}.${img.mime.split('/')[1]}`)
      await writeFile(file, Buffer.from(img.base64, 'base64'))
      return { type: 'media', path: file }
    }
    const toWire = async (m, sees) => {
      if (m.role === 'tool') return { role: 'tool', content: m.text, toolCallId: m.toolCallId }
      return {
        role: m.role,
        content: m.images?.length && sees ? [...await Promise.all(m.images.map(save)), { type: 'text', text: m.text }] : m.text,
        ...(m.reasoning ? { reasoning: m.reasoning } : {}),
        ...(m.toolCalls?.length ? { toolCalls: m.toolCalls.map((c) => ({ id: c.id, name: c.name, arguments: c.args })) } : {}),
      }
    }

    const known = new Map()
    const info = async (name) => {
      if (!known.has(name)) {
        const sdk = await qvac(), of = async (n) => sdk.getModelInfo({ name: n }).catch(() => undefined), eyePart = partner(sdk, name), v = sdk[name]
        const [model, eye] = await Promise.all([of(name), eyePart && of(eyePart.name)])
        known.set(name, { here: !!model?.isCached, bytes: (model?.expectedSize ?? 0) + (eye?.expectedSize ?? 0), title: v?.src && titleFrom(v), about: v?.src && kindOf(v, false).about, quant: v?.quantization?.toUpperCase() })
      }
      return known.get(name)
    }
    const manage = {
      source: 'QVAC\'s own list',
      list: () => Promise.all(names.map(async (name) => {
        const { here, bytes, title, about, quant } = await info(name)
        return { id: path.basename(name), name: title, about, bytes: bytes || undefined, context: ctxSize, vision: !!eyes(name), state: held?.name === name ? held.id ? 'loaded' : 'loading' : 'stored', note: here || !bytes ? quant : 'not downloaded yet', removable: here }
      })),
      async load(id, { signal } = {}) { working++; try { for await (const _ of ready(id, signal ?? new AbortController().signal)); known.clear() } finally { working--; rest() } },
      unload: drop,
      async remove(id) {
        const name = names.find((n) => path.basename(n) === id), sdk = await qvac(), rest = names.filter((n) => n !== name)
        if (held?.name === name) await drop()
        const eye = partner(sdk, name), shared = eye && rest.some((r) => partner(sdk, r) === eye)
        for (const v of [sdk[name], shared ? undefined : eye]) if (v?.src) await sdk.deleteCache({ modelSrc: v.src })
        known.clear()
        return { model: rest.join(',') }
      },
      async find(words) {
        const sdk = await qvac(), q = words.toLowerCase().split(/[\s_-]+/).filter(Boolean), families = new Map(), good = new Set([...MODELS.map(([id]) => id), ...LARGE])
        for (const v of Object.values(sdk)) {
          if (!v?.src || v.addon !== 'llm' || NO_CHAT.test(v.name)) continue
          const eye = partner(sdk, v.name), title = titleFrom(v), kind = kindOf(v, !!eye), quant = (v.quantization ?? 'File').toUpperCase().replace(/^AD_/, '')
          if (!q.every((w) => `${title} ${v.name} ${kind.tags.join(' ')} ${kind.about}`.toLowerCase().includes(w))) continue
          const f = families.get(title) ?? { id: title, name: title, about: kind.about, tags: kind.tags, sizes: [] }
          if (good.has(v.name)) f.suggested = true
          // The same model is there in one file and in parts.
          if (!f.sizes.some((s) => s.name === quant)) f.sizes.push({ id: v.name, name: quant, bytes: v.expectedSize + (eye?.expectedSize ?? 0), vision: !!eye })
          families.set(title, f)
        }
        return [...families.values()].map((f) => ({ ...f, sizes: f.sizes.sort((a, b) => a.bytes - b.bytes) })).sort((a, b) => Number(!!b.suggested) - Number(!!a.suggested) || a.sizes[0].bytes - b.sizes[0].bytes)
      },
      async download(name, step, signal) {
        const sdk = await qvac(), parts = [sdk[name], partner(sdk, name)].filter((v) => v?.src), total = parts.reduce((n, v) => n + v.expectedSize, 0)
        let before = 0
        for (const v of parts) {
          signal.throwIfAborted()
          const job = sdk.downloadAsset({ assetSrc: v.src, onProgress: (p) => step(before + p.downloaded, total) }), stop = () => void sdk.cancel({ requestId: job.requestId }).catch(() => {})
          signal.addEventListener('abort', stop, { once: true })
          try { await job } finally { signal.removeEventListener('abort', stop) }
          before += v.expectedSize
        }
        known.clear()
        return names.includes(name) ? undefined : { model: [...names, name].join(',') }
      },
    }

    return {
      manage,
      async listModels() {
        // The SDK is only asked for names we do not know, since it takes a moment to load.
        const title = async (n) => MODELS.find(([id]) => id === n)?.[1].split(',')[0] ?? (/^[A-Z0-9_]+$/.test(n) ? await qvac().then((sdk) => sdk[n]?.src && titleFrom(sdk[n]), () => undefined) : undefined)
        return Promise.all(names.map(async (n) => ({ id: path.basename(n), name: await title(n), contextWindow: ctxSize, vision: !!eyes(n), tools: true })))
      },

      async *chat(req, signal) {
        working++; clearTimeout(clock)
        try { yield* this.answer(req, signal) } catch (e) {
          // Refused before anything was written, so asking again is safe.
          if (!/reasoning_effort is unsupported/.test(e?.message) || plain.has(req.model)) throw e
          plain.add(req.model)
          yield* this.answer(req, signal)
        } finally { working--; rest() }
      },

      async *answer(req, signal) {
        const { completion, cancel } = await qvac()
        // Downloads and loads the model the first time, which can take long.
        const modelId = yield* ready(req.model, signal)
        signal.throwIfAborted()
        const key = createHash('sha256').update(req.system).update(req.messages[0]?.id ?? '').digest('hex').slice(0, 24)
        if (options.cache !== false) keys.add(key)
        const run = completion({
          modelId, stream: true, captureThinking: true,
          history: [{ role: 'system', content: req.system }, ...await Promise.all(req.messages.map((m) => toWire(m, !!eyes(held?.name ?? ''))))],
          ...(options.cache !== false ? { kvCache: key } : {}),
          ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', ...t })) } : {}),
          generationParams: { ...Object.fromEntries(['temperature', 'topP', 'topK', 'repeatPenalty'].flatMap((k) => (req.sampling?.[k] === undefined ? [] : [[k, req.sampling[k]]]))), ...(req.maxOutputTokens ? { predict: req.maxOutputTokens } : {}), ...(req.effort === 'none' ? { reasoningBudget: 0 } : req.effort !== 'default' && !plain.has(req.model) ? { reasoningEffort: req.effort } : {}) },
        })
        const stop = () => void cancel({ requestId: run.requestId }).catch(() => {})
        signal.addEventListener('abort', stop, { once: true })
        // Failures also arrive as an event; without this they would count as unhandled.
        run.final.catch(() => {})
        let reason = 'stop'
        try {
          for await (const e of run.events) {
            signal.throwIfAborted()
            if (e.type === 'contentDelta') yield { type: 'text', delta: e.text }
            else if (e.type === 'thinkingDelta') yield { type: 'reasoning', delta: e.text }
            else if (e.type === 'toolCall') yield { type: 'tool_call', call: { id: e.call.id || host.newCallId(), name: e.call.name, ...host.parseArgs(e.call.arguments) } }
            // Handed on as text, from which Zeroth recovers calls where it can.
            else if (e.type === 'toolError') yield { type: 'text', delta: e.error.raw ?? '' }
            else if (e.type === 'completionStats') yield { type: 'usage', promptTokens: (e.stats.promptTokens ?? 0) + (e.stats.cacheTokens ?? 0), cachedTokens: e.stats.cacheTokens ?? 0, outputTokens: e.stats.generatedTokens ?? 0, outputPerSecond: e.stats.tokensPerSecond }
            else if (e.type === 'completionDone') {
              if (e.stopReason === 'error') throw new Error(e.error?.message ?? 'QVAC stopped with an error.')
              if (e.stopReason === 'length') reason = 'length'
            }
          }
          signal.throwIfAborted()
        } finally { signal.removeEventListener('abort', stop) }
        yield { type: 'finish', reason }
      },

      async dispose() {
        await drop()
        if (images) await rm(await images, { recursive: true, force: true })
      },
    }
  },
}
