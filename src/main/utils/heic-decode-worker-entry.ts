/**
 * The HEIC decode worker (#481, ADR 0068). The main build emits it beside the main bundle as
 * `HEIC_DECODE_WORKER_FILE_NAME` (scripts/vite/main-worker-entries.ts), and
 * heic-image-conversion.ts starts one per decode, by path, with one `HeicDecodeJob` as
 * `workerData`. It answers with one `HeicDecodeReply`, the pixels transferred rather than copied.
 *
 * libheif decodes synchronously, on whichever thread calls it, so it runs here rather than on the
 * GUI's or the Session Host's main thread. It loads `heic-decode` and libheif's plain loader from
 * the installed packages, by the paths in the job, and hands libheif its wasm read as a file.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { parentPort, workerData } from 'node:worker_threads'
import {
  type HeicDecodeReply,
  type HeicDecoderFiles,
  isHeicDecodedPixels,
  isHeicDecodeJob,
} from './heic-decode-job'

/** libheif's emscripten loader: takes the wasm binary and returns the libheif module. */
type LibheifLoader = (options: { readonly wasmBinary: Uint8Array }) => unknown

/** `heic-decode`'s `lib.js`: binds a decoder to the libheif module it is given. */
type HeicDecoderFactory = (libheif: unknown) => unknown

interface HeicDecoder {
  readonly one: (input: { readonly buffer: Uint8Array }) => Promise<unknown>
}

// The packages are untyped JavaScript, so each export the worker calls is checked to be a function
// where it is loaded. The checks are plain so the worker bundles no library.
function isFunction(value: unknown): value is (...args: never[]) => unknown {
  return typeof value === 'function'
}

function isLibheifLoader(value: unknown): value is LibheifLoader {
  return isFunction(value)
}

function isHeicDecoderFactory(value: unknown): value is HeicDecoderFactory {
  return isFunction(value)
}

function isHeicDecoder(value: unknown): value is HeicDecoder {
  return typeof value === 'object' && value !== null && isFunction(Reflect.get(value, 'one'))
}

function loadDecoder(files: HeicDecoderFiles) {
  const load = createRequire(__filename)
  const libheifLoader: unknown = load(files.libheif)
  const decoderFactory: unknown = load(files.decoder)
  if (!isLibheifLoader(libheifLoader) || !isHeicDecoderFactory(decoderFactory)) {
    throw new Error('The HEIC decoder packages are not what the decode worker calls.')
  }
  const decoder = decoderFactory(libheifLoader({ wasmBinary: readFileSync(files.wasm) }))
  if (!isHeicDecoder(decoder)) {
    throw new Error('The HEIC decoder packages are not what the decode worker calls.')
  }
  return decoder
}

async function decode() {
  if (!isHeicDecodeJob(workerData)) {
    throw new Error('The HEIC decode worker received an invalid job.')
  }
  const image = await loadDecoder(workerData.files).one({ buffer: workerData.bytes })
  if (!isHeicDecodedPixels(image)) throw new Error('The HEIC decoder returned no pixels.')
  return image
}

function startHeicDecodeWorker() {
  const port = parentPort
  if (port === null) throw new Error('The HEIC decoder runs only as a worker thread.')
  const reply = (message: HeicDecodeReply, transfer: readonly ArrayBuffer[] = []) =>
    port.postMessage(message, [...transfer])
  void decode().then(
    (image) => {
      const { data, width, height } = image
      // heic-decode allocates the pixels' own buffer for libheif to fill, so it is moved, not copied.
      const transfer = data.buffer instanceof ArrayBuffer ? [data.buffer] : []
      reply({ ok: true, data, width, height }, transfer)
    },
    (error: unknown) =>
      reply({ ok: false, error: error instanceof Error ? error.message : String(error) }),
  )
}

startHeicDecodeWorker()
