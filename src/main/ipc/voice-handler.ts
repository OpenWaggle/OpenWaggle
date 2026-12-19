import { assertMatching, P } from '@diegogbrisa/ts-match'
import { AUDIO_RECORDING } from '@shared/constants/audio-config'
import { DOUBLE_FACTOR } from '@shared/constants/math'
import { VOICE_TIMEOUT } from '@shared/constants/time'
import { decodeUnknownOrThrow } from '@shared/schema'
import { voiceTranscriptionRequestSchema } from '@shared/schemas/voice'
import {
  VOICE_MODEL_BASE,
  VOICE_MODEL_TINY,
  type VoiceModel,
  type VoiceTranscriptionResult,
} from '@shared/types/voice'
import * as Effect from 'effect/Effect'
import { defaultVoiceLanguage, type WhisperLanguageCode } from '@shared/voice-languages'
import { recordUsageStatisticsObservation } from '../application/usage-statistics-recording'
import { appPaths } from '../desktop-shell/app-paths'
import { systemIntegration } from '../desktop-shell/system-integration'
import { typedHandle } from './typed-ipc'
import { platformPath } from '../platform/platform-services'
import { withFileSystem } from '../platform/platform-file-errors'

const PCM16_SIGNED_NORMALIZATION_FACTOR = 32768

const VOICE_MODEL_CONFIG: Record<VoiceModel, { modelId: string; dtype: 'fp32' | 'q8' }> = {
  tiny: {
    modelId: 'Xenova/whisper-tiny.en',
    dtype: 'q8',
  },
  base: {
    modelId: 'Xenova/whisper-base',
    dtype: 'fp32',
  },
}

type WhisperTranscriber = (
  audio: Float32Array,
  options?: WhisperTranscriberOptions,
) => Promise<unknown>

interface WhisperTranscriberOptions {
  readonly dtype?: 'fp32' | 'q8'
  readonly task?: 'transcribe'
  readonly return_timestamps?: boolean
  readonly chunk_length_s?: number
  readonly stride_length_s?: number
  readonly language?: string
}

function isWhisperTranscriber(value: unknown): value is WhisperTranscriber {
  return typeof value === 'function'
}

interface TransformersEnv {
  allowLocalModels?: boolean
  allowRemoteModels?: boolean
  cacheDir?: string
  backends?: {
    onnx?: {
      logLevel?: 'verbose' | 'info' | 'warning' | 'error' | 'fatal'
    }
  }
}

interface TransformersModule {
  env: TransformersEnv
  pipeline: (task: string, model: string, options?: WhisperTranscriberOptions) => Promise<unknown>
}

const MODEL_IDLE_TIMEOUT = VOICE_TIMEOUT.MODEL_IDLE_MS
const VOICE_MODELS: readonly VoiceModel[] = [VOICE_MODEL_TINY, VOICE_MODEL_BASE]

const transcriberPromises: Partial<Record<VoiceModel, Promise<WhisperTranscriber>>> = {}
const lastUsedAt: Partial<Record<VoiceModel, number>> = {}
const evictionTimers: Partial<Record<VoiceModel, ReturnType<typeof setTimeout>>> = {}

function isTransformersEnv(value: unknown): value is TransformersEnv {
  return typeof value === 'object' && value !== null
}

function isTransformersPipeline(value: unknown): value is TransformersModule['pipeline'] {
  return typeof value === 'function'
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

function pcm16BytesToFloat32(bytes: Uint8Array) {
  const sampleCount = Math.floor(bytes.byteLength / DOUBLE_FACTOR)
  const normalized = new Float32Array(sampleCount)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let index = 0; index < sampleCount; index += 1) {
    const value = view.getInt16(index * DOUBLE_FACTOR, true)
    normalized[index] = Math.max(-1, Math.min(1, value / PCM16_SIGNED_NORMALIZATION_FACTOR))
  }
  return normalized
}

function extractTranscriptionText(result: unknown) {
  if (typeof result === 'string') {
    return result.trim()
  }
  if (typeof result !== 'object' || result === null) {
    return ''
  }
  if (!('text' in result) || typeof result.text !== 'string') {
    return ''
  }
  return result.text.trim()
}

function mapLoadError(error: unknown, model: VoiceModel) {
  const message = error instanceof Error ? error.message : 'Unknown model load error.'
  const label = model === VOICE_MODEL_BASE ? 'base' : 'tiny'
  if (
    /sharp/i.test(message) &&
    /(cannot find module|went wrong installing|sharp-darwin|sharp-linux|sharp-win32)/i.test(message)
  ) {
    return 'Local voice dependency is missing (sharp). Run `pnpm install` or `pnpm rebuild sharp`, then restart OpenWaggle.'
  }
  if (/(network|fetch|download|ENOTFOUND|ECONN|timed out)/i.test(message)) {
    return `Local Whisper ${label} model is not available yet. Connect once to download it, then retry.`
  }
  return `Unable to load local Whisper ${label} model. Verify local dependencies and retry.`
}

function mapTranscriptionError(error: unknown) {
  const message = error instanceof Error ? error.message : 'Unknown transcription error.'
  return `Local voice transcription failed: ${message}`
}

async function loadTranscriber(model: VoiceModel) {
  const path = platformPath()
  const existing = transcriberPromises[model]
  if (existing) return existing

  const config = VOICE_MODEL_CONFIG[model]
  const transcriberPromise = (async () => {
    const imported: unknown = await import('@huggingface/transformers')
    assertTransformersModule(imported)

    const cacheDir = path.join(appPaths.userData(), 'models', 'transformers')
    await withFileSystem((fs) => fs.makeDirectory(cacheDir, { recursive: true }))

    imported.env.allowLocalModels = true
    imported.env.allowRemoteModels = true
    imported.env.cacheDir = cacheDir
    if (imported.env.backends?.onnx) {
      imported.env.backends.onnx.logLevel = 'error'
    }

    const transcriber = await imported.pipeline('automatic-speech-recognition', config.modelId, {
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

/**
 * An English-only Whisper model (`*.en`) refuses a `task` or `language` option: transformers.js
 * throws "Cannot specify `task` or `language` for an English-only model".
 */
function isEnglishOnlyModel(model: VoiceModel) {
  return VOICE_MODEL_CONFIG[model].modelId.endsWith('.en')
}

/** The voice language before the person picks one: the system's, when Whisper supports it. */
function systemVoiceLanguage() {
  return defaultVoiceLanguage(systemIntegration.preferredSystemLanguages())
}

/**
 * The options of one transcription. A multilingual model gets the language to transcribe as,
 * since transformers.js detects none and would otherwise transcribe every language as English
 * (#512).
 */
function transcriptionOptions(model: VoiceModel, language: WhisperLanguageCode | undefined) {
  const chunking = {
    return_timestamps: false,
    chunk_length_s: AUDIO_RECORDING.CHUNK_LENGTH_S,
    stride_length_s: AUDIO_RECORDING.STRIDE_LENGTH_S,
  }
  if (isEnglishOnlyModel(model)) return chunking
  const options: WhisperTranscriberOptions = {
    ...chunking,
    task: 'transcribe',
    language: language ?? systemVoiceLanguage(),
  }
  return options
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

function markModelUsed(model: VoiceModel) {
  lastUsedAt[model] = Date.now()
  scheduleEviction(model)
}

export function resetVoiceHandlerForTests() {
  for (const model of VOICE_MODELS) {
    delete transcriberPromises[model]
    delete lastUsedAt[model]
    const timer = evictionTimers[model]
    if (timer) clearTimeout(timer)
    delete evictionTimers[model]
  }
}

export function registerVoiceHandlers() {
  typedHandle('voice:get-system-language', () => Effect.sync(systemVoiceLanguage))
  typedHandle('voice:transcribe-local', (_event, rawPayload: unknown) =>
    Effect.gen(function* () {
      const payload = decodeUnknownOrThrow(voiceTranscriptionRequestSchema, rawPayload)
      const model = payload.model ?? VOICE_MODEL_BASE
      const sampleCount = Math.floor(payload.pcm16.byteLength / DOUBLE_FACTOR)
      if (sampleCount <= 0) {
        return yield* Effect.fail(new Error('Audio payload is empty.'))
      }
      const maxSampleCount = payload.sampleRate * AUDIO_RECORDING.MAX_SECONDS
      if (sampleCount > maxSampleCount) {
        return yield* Effect.fail(
          new Error(
            `Audio exceeds ${String(AUDIO_RECORDING.MAX_SECONDS)} seconds; record a shorter clip.`,
          ),
        )
      }
      const audio = pcm16BytesToFloat32(payload.pcm16)

      const transcriber = yield* Effect.tryPromise({
        try: () => loadTranscriber(model),
        catch: (error) => new Error(mapLoadError(error, model)),
      })

      const options = transcriptionOptions(model, payload.language)
      const rawResult = yield* Effect.tryPromise({
        try: () => transcriber(audio, options),
        catch: (error) => new Error(mapTranscriptionError(error)),
      })
      markModelUsed(model)
      yield* recordUsageStatisticsObservation({ kind: 'feature', flag: 'voice' })
      const text = extractTranscriptionText(rawResult)
      const response: VoiceTranscriptionResult = { text, model }
      return response
    }),
  )
}
