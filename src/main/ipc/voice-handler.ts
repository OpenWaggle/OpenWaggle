import { AUDIO_RECORDING } from '@shared/constants/audio-config'
import { DOUBLE_FACTOR } from '@shared/constants/math'
import { decodeUnknownOrThrow } from '@shared/schema'
import { voiceTranscriptionRequestSchema } from '@shared/schemas/voice'
import {
  VOICE_MODEL_BASE,
  type VoiceModel,
  type VoiceTranscriptionResult,
} from '@shared/types/voice'
import * as Effect from 'effect/Effect'
import { defaultVoiceLanguage, type WhisperLanguageCode } from '@shared/voice-languages'
import { recordUsageStatisticsObservation } from '../application/usage-statistics-recording'
import { systemIntegration } from '../desktop-shell/system-integration'
import {
  loadVoiceTranscriber,
  prepareVoiceModel,
  resetVoiceModelForTests,
  voiceModelStatus,
} from '../voice/voice-model'
import {
  markModelUsed,
  resetWhisperRuntimeForTests,
  VOICE_MODEL_CONFIG,
  type WhisperTranscriberOptions,
} from '../voice/whisper-runtime'
import { typedHandle } from './typed-ipc'

const PCM16_SIGNED_NORMALIZATION_FACTOR = 32768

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

export function resetVoiceHandlerForTests() {
  resetWhisperRuntimeForTests()
  resetVoiceModelForTests()
}

export function registerVoiceHandlers() {
  typedHandle('voice:get-system-language', () => Effect.sync(systemVoiceLanguage))
  typedHandle('voice:get-model-status', () => Effect.sync(voiceModelStatus))
  typedHandle('voice:prepare-model', () => Effect.sync(prepareVoiceModel))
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
        try: () => loadVoiceTranscriber(model),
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
