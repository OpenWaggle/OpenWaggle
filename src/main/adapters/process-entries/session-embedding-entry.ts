/**
 * Session embedding inference in its own process (session-embedding-process.ts, D3): loads
 * transformers.js from the path in its job, answers each `embed` request in order, and ends when
 * the Host disconnects. The main build emits it as `SESSION_EMBEDDING_FILE_NAME`
 * (scripts/vite/main-worker-entries.ts); the Host starts it by path with its job as data.
 *
 * ONNX threads are capped so a batch does not take every core. The child kills itself with SIGKILL
 * instead of `process.exit()`: a normal exit runs onnxruntime-node's static `Ort::Env` destructor,
 * which calls `std::terminate()` once the model is loaded. The resulting SIGABRT made macOS show
 * "OpenWaggle quit unexpectedly" every time the child went idle. A thrown error or an unhandled
 * rejection after the model loads would exit, and abort, the same way, so it is written to stderr
 * (the parent keeps the tail) and the child is killed. There is nothing to flush, and the OS
 * reclaims the memory either way.
 */
import { createRequire } from 'node:module'
import { readChildScriptJob } from '../../child-script-job.ts'
import { isSessionEmbeddingJob, isSessionEmbeddingRequest } from '../session-embedding-job.ts'

const INTRA_OP_THREADS = 2

/** What the child reads of transformers.js: its settings and its pipeline factory. */
interface TransformersModule {
  readonly env: { localModelPath?: string; allowRemoteModels?: boolean }
  readonly pipeline: (task: string, model: string, options: object) => Promise<unknown>
}

/** A feature-extraction pipeline and the tensor it returns. */
type Extractor = (texts: readonly string[], options: object) => Promise<unknown>

interface Tensor {
  readonly data: ArrayLike<number>
  readonly dims: ArrayLike<number>
  readonly dispose: () => void
}

function die(error: unknown) {
  let text = 'embedding child: unprintable error'
  try {
    const stack: unknown =
      typeof error === 'object' && error !== null ? Reflect.get(error, 'stack') : undefined
    text = String(stack || error)
  } catch {
    // An error with no string form keeps the fixed text above.
  }
  try {
    process.stderr.write(`${text}\n`, () => process.kill(process.pid, 'SIGKILL'))
  } catch {
    process.kill(process.pid, 'SIGKILL')
  }
}

function isTransformersModule(value: unknown): value is TransformersModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    'env' in value &&
    typeof value.env === 'object' &&
    value.env !== null &&
    'pipeline' in value &&
    typeof value.pipeline === 'function'
  )
}

function isExtractor(value: unknown): value is Extractor {
  return typeof value === 'function'
}

function isTensor(value: unknown): value is Tensor {
  return (
    typeof value === 'object' &&
    value !== null &&
    'data' in value &&
    'dims' in value &&
    'dispose' in value &&
    typeof value.dispose === 'function'
  )
}

function errorMessage(error: unknown) {
  const text: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'message') : undefined
  return String(text || error)
}

function send(message: object) {
  process.send?.(message)
}

function start() {
  const job = readChildScriptJob(isSessionEmbeddingJob)
  const transformers: unknown = createRequire(job.transformersPath)(job.transformersPath)
  let extractor: Promise<unknown> | undefined
  const load = async () => {
    if (!isTransformersModule(transformers)) {
      throw new Error(`${job.transformersPath} is not transformers.js.`)
    }
    if (job.localModelPath !== undefined) transformers.env.localModelPath = job.localModelPath
    if (job.allowRemoteModels !== undefined) {
      transformers.env.allowRemoteModels = job.allowRemoteModels
    }
    extractor ??= transformers.pipeline('feature-extraction', job.modelId, {
      revision: job.revision,
      dtype: job.dtype,
      session_options: { intraOpNumThreads: INTRA_OP_THREADS, interOpNumThreads: 1 },
    })
    const loaded = await extractor
    if (!isExtractor(loaded)) throw new Error('transformers.js returned no pipeline.')
    return loaded
  }
  const embed = async (id: number, texts: readonly string[]) => {
    try {
      const output = await (await load())(texts, { pooling: 'mean', normalize: true })
      if (!isTensor(output)) throw new Error('transformers.js returned no tensor.')
      const data = Float32Array.from(output.data)
      const dims = Array.from(output.dims)
      output.dispose()
      send({ type: 'result', id, dims, data })
    } catch (error) {
      send({ type: 'error', id, error: errorMessage(error) })
    }
  }
  // One request at a time, in order.
  let queue = Promise.resolve()
  process.on('message', (message: unknown) => {
    if (!isSessionEmbeddingRequest(message)) return
    queue = queue.then(() => embed(message.id, message.texts))
  })
  process.on('disconnect', () => process.kill(process.pid, 'SIGKILL'))
}

process.on('uncaughtException', die)
process.on('unhandledRejection', die)
try {
  start()
} catch (error) {
  die(error)
}
