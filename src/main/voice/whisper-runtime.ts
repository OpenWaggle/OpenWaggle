/**
 * The transformers.js glue for local voice transcription, in the GUI main process: loading a
 * Whisper pipeline for transcription, and downloading the model in the background (#464).
 */
import { assertMatching, P } from '@diegogbrisa/ts-match'
import { VOICE_TIMEOUT } from '@shared/constants/time'
import { VOICE_MODEL_BASE, VOICE_MODEL_TINY, type VoiceModel } from '@shared/types/voice'
import { makeAsyncContext } from '../adapters/platform/async-context'
import { appPaths } from '../desktop-shell/app-paths'
import { isMissingPath, withFileSystem } from '../platform/platform-file-errors'
import { platformPath } from '../platform/platform-services'
import type { VoiceModelDownloadProgress, VoiceModelDownloadSource } from './voice-model-download'

const SPEECH_RECOGNITION_TASK = 'automatic-speech-recognition'

export const VOICE_MODEL_CONFIG: Record<VoiceModel, { modelId: string; dtype: 'fp32' | 'q8' }> = {
  tiny: {
    modelId: 'Xenova/whisper-tiny.en',
    dtype: 'q8',
  },
  base: {
    modelId: 'Xenova/whisper-base',
    dtype: 'fp32',
  },
}

export type WhisperTranscriber = (
  audio: Float32Array,
  options?: WhisperTranscriberOptions,
) => Promise<unknown>

export interface WhisperTranscriberOptions {
  readonly task?: 'transcribe'
  readonly return_timestamps?: boolean
  readonly chunk_length_s?: number
  readonly stride_length_s?: number
  readonly language?: string
}

interface PipelineOptions {
  readonly dtype: 'fp32' | 'q8'
  readonly progress_callback?: (info: unknown) => void
}

type TransformersFetch = (input: string | URL, init?: RequestInit) => Promise<unknown>

interface TransformersEnv {
  allowLocalModels?: boolean
  allowRemoteModels?: boolean
  cacheDir?: string
  fetch?: TransformersFetch
  backends?: {
    onnx?: {
      logLevel?: 'verbose' | 'info' | 'warning' | 'error' | 'fatal'
    }
  }
}

interface TransformersModule {
  env: TransformersEnv
  pipeline: (task: string, model: string, options?: PipelineOptions) => Promise<unknown>
}

interface Disposable {
  readonly dispose: () => Promise<unknown>
}

const MODEL_IDLE_TIMEOUT = VOICE_TIMEOUT.MODEL_IDLE_MS
const VOICE_MODELS: readonly VoiceModel[] = [VOICE_MODEL_TINY, VOICE_MODEL_BASE]

const transcriberPromises: Partial<Record<VoiceModel, Promise<WhisperTranscriber>>> = {}
const lastUsedAt: Partial<Record<VoiceModel, number>> = {}
const evictionTimers: Partial<Record<VoiceModel, ReturnType<typeof setTimeout>>> = {}

/**
 * The signal of the background download: the requests its own `pipeline()` call makes carry it.
 * Scoped to that call, so a transcription load running alongside never sees it.
 */
const downloadSignal = makeAsyncContext<AbortSignal>()
let signalFetch: TransformersFetch | null = null

function isWhisperTranscriber(value: unknown): value is WhisperTranscriber {
  return typeof value === 'function'
}

function isTransformersEnv(value: unknown): value is TransformersEnv {
  return typeof value === 'object' && value !== null
}

function isTransformersPipeline(value: unknown): value is TransformersModule['pipeline'] {
  return typeof value === 'function'
}

function isDisposable(value: unknown): value is Disposable {
  return (
    (typeof value === 'function' || typeof value === 'object') &&
    value !== null &&
    'dispose' in value &&
    typeof value.dispose === 'function'
  )
}

function assertTransformersModule(value: unknown): asserts value is TransformersModule {
  try {
    assertMatching(
      {
        env: P.when(isTransformersEnv),
        pipeline: P.when(isTransformersPipeline),
      },
      value,
    )
  } catch {
    throw new Error('Transformers runtime is unavailable.')
  }
}

function transformersCacheDirectory() {
  return platformPath().join(appPaths.userData(), 'models', 'transformers')
}

/** Lets the background download abort the requests transformers.js makes, which take no signal. */
function installSignalFetch(env: TransformersEnv) {
  const baseFetch = env.fetch
  if (!baseFetch || baseFetch === signalFetch) return
  signalFetch = (input, init) => {
    const signal = downloadSignal.get()
    if (!signal) return baseFetch(input, init)
    const signals = init?.signal ? [init.signal, signal] : [signal]
    return baseFetch(input, { ...init, signal: AbortSignal.any(signals) })
  }
  env.fetch = signalFetch
}

async function configuredTransformers() {
  const imported: unknown = await import('@huggingface/transformers')
  assertTransformersModule(imported)

  const cacheDir = transformersCacheDirectory()
  await withFileSystem((fs) => fs.makeDirectory(cacheDir, { recursive: true }))

  imported.env.allowLocalModels = true
  imported.env.allowRemoteModels = true
  imported.env.cacheDir = cacheDir
  if (imported.env.backends?.onnx) {
    imported.env.backends.onnx.logLevel = 'error'
  }
  installSignalFetch(imported.env)
  return imported
}

export async function loadTranscriber(model: VoiceModel) {
  const existing = transcriberPromises[model]
  if (existing) return existing

  const config = VOICE_MODEL_CONFIG[model]
  const transcriberPromise = (async () => {
    const transformers = await configuredTransformers()
    const transcriber = await transformers.pipeline(SPEECH_RECOGNITION_TASK, config.modelId, {
      dtype: config.dtype,
    })
    if (!isWhisperTranscriber(transcriber)) {
      throw new Error('Whisper transcriber could not be created.')
    }
    return transcriber
  })().catch((error: unknown) => {
    delete transcriberPromises[model]
    throw error
  })

  transcriberPromises[model] = transcriberPromise
  return transcriberPromise
}

function scheduleEviction(model: VoiceModel) {
  const existingTimer = evictionTimers[model]
  if (existingTimer) clearTimeout(existingTimer)

  evictionTimers[model] = setTimeout(() => {
    const last = lastUsedAt[model] ?? 0
    if (Date.now() - last >= MODEL_IDLE_TIMEOUT) {
      delete transcriberPromises[model]
      delete lastUsedAt[model]
      delete evictionTimers[model]
    }
  }, MODEL_IDLE_TIMEOUT)
}

export function markModelUsed(model: VoiceModel) {
  lastUsedAt[model] = Date.now()
  scheduleEviction(model)
}

export function resetWhisperRuntimeForTests() {
  for (const model of VOICE_MODELS) {
    delete transcriberPromises[model]
    delete lastUsedAt[model]
    const timer = evictionTimers[model]
    if (timer) clearTimeout(timer)
    delete evictionTimers[model]
  }
}

/**
 * The file that says a model is downloaded. Checking it costs no transformers.js import, which
 * adds about 40 MB to the process, at every launch.
 */
function downloadedMarkerPath(model: VoiceModel) {
  const { modelId, dtype } = VOICE_MODEL_CONFIG[model]
  return platformPath().join(
    transformersCacheDirectory(),
    ...modelId.split('/'),
    `.openwaggle-downloaded-${dtype}`,
  )
}

/** Records that every file `model` needs is in the cache: it just loaded from there. */
export async function rememberWhisperModelDownloaded(model: VoiceModel) {
  const marker = downloadedMarkerPath(model)
  await withFileSystem((fs) =>
    fs.makeDirectory(platformPath().dirname(marker), { recursive: true }),
  )
  await withFileSystem((fs) => fs.writeFileString(marker, `${VOICE_MODEL_CONFIG[model].modelId}\n`))
}

async function isWhisperModelDownloaded(model: VoiceModel) {
  try {
    return await withFileSystem((fs) => fs.exists(downloadedMarkerPath(model)))
  } catch (error) {
    if (isMissingPath(error)) return false
    throw error
  }
}

/** The aggregate across the model's files that transformers.js reports as `progress_total`. */
function totalProgressOf(info: unknown) {
  if (typeof info !== 'object' || info === null) return null
  if (!('status' in info) || info.status !== 'progress_total') return null
  if (!('loaded' in info) || typeof info.loaded !== 'number') return null
  if (!('total' in info) || typeof info.total !== 'number') return null
  const progress: VoiceModelDownloadProgress = { loadedBytes: info.loaded, totalBytes: info.total }
  return progress
}

/** The file a per-file `initiate` or `done` event names, if `info` is one. */
function fileEventOf(info: unknown) {
  if (typeof info !== 'object' || info === null) return null
  if (!('status' in info) || (info.status !== 'initiate' && info.status !== 'done')) return null
  if (!('file' in info) || typeof info.file !== 'string') return null
  return { status: info.status, file: info.file }
}

/**
 * Downloads `model` the way transcription loads it, with the same files and dtype: transformers.js
 * keeps the files it finished, so an interrupted download resumes with the rest. The pipeline is
 * loaded to do it and released at once; transcription loads its own when someone speaks.
 */
export function whisperModelDownloadSource(model: VoiceModel) {
  const { modelId, dtype } = VOICE_MODEL_CONFIG[model]
  const source: VoiceModelDownloadSource = {
    isCached: () => isWhisperModelDownloaded(model),
    download: async ({ signal, onActivity, onFilesReceived }) => {
      const transformers = await configuredTransformers()
      signal.throwIfAborted()
      const loadingFiles = new Set<string>()
      const loaded = await downloadSignal.run(signal, () =>
        transformers.pipeline(SPEECH_RECOGNITION_TASK, modelId, {
          dtype,
          progress_callback: (info) => {
            onActivity(totalProgressOf(info))
            const fileEvent = fileEventOf(info)
            if (fileEvent?.status === 'initiate') loadingFiles.add(fileEvent.file)
            if (fileEvent?.status !== 'done') return
            loadingFiles.delete(fileEvent.file)
            if (loadingFiles.size === 0) onFilesReceived()
          },
        }),
      )
      if (isDisposable(loaded)) await loaded.dispose()
      signal.throwIfAborted()
      await rememberWhisperModelDownloaded(model)
    },
  }
  return source
}
