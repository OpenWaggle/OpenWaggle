/**
 * The HEIC decode worker's contract (heic-decode-worker-entry.ts): the job the GUI or the Session
 * Host hands it as `workerData`, and the one reply it posts back. It imports nothing but
 * the package resolver (`node:module`), so neither side bundles a schema library or the decoder.
 */
import { resolvePackage } from '../adapters/platform/package-resolution'

/** The file the main build emits the HEIC decode worker entry to, beside the main bundle. */
export const HEIC_DECODE_WORKER_FILE_NAME = 'heic-decode-worker-entry.js'

/** Why a decode failed when the worker gave no reason. */
export const HEIC_DECODE_FAILED = 'The HEIC image could not be decoded.'

export interface HeicDecoderFiles {
  /** `heic-decode`'s decoder, which takes the libheif module it runs on. */
  readonly decoder: string
  /** libheif's emscripten loader, without the wasm inlined as base64. */
  readonly libheif: string
  /** The libheif wasm binary the loader is handed, a separate replaceable file (ADR 0068). */
  readonly wasm: string
}

/**
 * The decoder's files as code in `fromFile` resolves them. `libheif-js` is resolved from
 * `heic-decode`, which depends on it: the isolated linker does not hoist it to the project's own
 * `node_modules`.
 */
export function resolveHeicDecoderFiles(fromFile: string) {
  const decoder = resolvePackage('heic-decode/lib.js', fromFile)
  const resolveFromDecoder = (specifier: string) => resolvePackage(specifier, decoder)
  return {
    decoder,
    libheif: resolveFromDecoder('libheif-js/libheif-wasm/libheif.js'),
    wasm: resolveFromDecoder('libheif-js/libheif-wasm/libheif.wasm'),
  } satisfies HeicDecoderFiles
}

export interface HeicDecodeJob {
  readonly bytes: Uint8Array
  readonly files: HeicDecoderFiles
  /**
   * The most pixels the worker decodes. It reads the image's dimensions before it allocates the
   * pixel buffer, so an image the JPEG encode would refuse anyway (sharp's input limit,
   * `ATTACHMENT.MAX_HEIC_IMAGE_PIXELS`) is refused before about 4 bytes a pixel are allocated for
   * it. An image within the limit can still need up to about 1 GB in the worker.
   */
  readonly maxPixels: number
}

function isPath(value: unknown) {
  return typeof value === 'string' && value.length > 0
}

function isHeicDecoderFiles(value: unknown) {
  if (typeof value !== 'object' || value === null) return false
  return (
    'decoder' in value &&
    isPath(value.decoder) &&
    'libheif' in value &&
    isPath(value.libheif) &&
    'wasm' in value &&
    isPath(value.wasm)
  )
}

/**
 * Checks the `workerData` the decode worker receives: it crosses a thread boundary untyped. Plain
 * checks rather than Effect Schema, so the worker bundles no schema library.
 */
export function isHeicDecodeJob(value: unknown): value is HeicDecodeJob {
  if (typeof value !== 'object' || value === null) return false
  return (
    'bytes' in value &&
    value.bytes instanceof Uint8Array &&
    'files' in value &&
    isHeicDecoderFiles(value.files) &&
    'maxPixels' in value &&
    typeof value.maxPixels === 'number' &&
    Number.isSafeInteger(value.maxPixels) &&
    value.maxPixels > 0
  )
}

/** The image's RGBA pixels, the buffer transferred rather than copied. */
export interface HeicDecodedPixels {
  readonly data: Uint8ClampedArray
  readonly width: number
  readonly height: number
}

/** The one message the decode worker posts: the pixels, or why it has none. */
export type HeicDecodeReply =
  | ({ readonly ok: true } & HeicDecodedPixels)
  | { readonly ok: false; readonly error: string }

const RGBA_CHANNELS = 4

function isDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/**
 * Pixels as libheif returns them: whole-number dimensions and one RGBA byte quadruple per pixel. A
 * zero dimension passes, so the caller reports an image with no pixels as such.
 */
export function isHeicDecodedPixels(value: unknown): value is HeicDecodedPixels {
  if (typeof value !== 'object' || value === null) return false
  if (!('data' in value) || !(value.data instanceof Uint8ClampedArray)) return false
  if (!('width' in value) || !isDimension(value.width)) return false
  if (!('height' in value) || !isDimension(value.height)) return false
  return value.data.length === value.width * value.height * RGBA_CHANNELS
}

/** The decode worker's reply, checked, or `undefined` for anything else. */
export function heicDecodeReply(value: unknown) {
  if (typeof value !== 'object' || value === null || !('ok' in value)) return undefined
  if (value.ok === false) {
    const error = 'error' in value && typeof value.error === 'string' ? value.error : undefined
    return { ok: false, error: error ?? HEIC_DECODE_FAILED } satisfies HeicDecodeReply
  }
  if (value.ok === true && isHeicDecodedPixels(value)) {
    return {
      ok: true,
      data: value.data,
      width: value.width,
      height: value.height,
    } satisfies HeicDecodeReply
  }
  return undefined
}
