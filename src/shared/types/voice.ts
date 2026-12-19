import type { SchemaType } from '@shared/schema'
import type { voiceTranscriptionRequestSchema } from '@shared/schemas/voice'

export const VOICE_MODEL_TINY = 'tiny' as const
export const VOICE_MODEL_BASE = 'base' as const

export type VoiceModel = typeof VOICE_MODEL_TINY | typeof VOICE_MODEL_BASE

export type VoiceTranscriptionRequest = SchemaType<typeof voiceTranscriptionRequestSchema>

export interface VoiceTranscriptionResult {
  text: string
  model: VoiceModel
}

/**
 * Where the voice model stands in the desktop app's main process (#464). It is downloaded in the
 * background after the first launch; `idle` is before anything checked it, and `failed` waits for
 * Retry or the next launch.
 */
export type VoiceModelStatus =
  | { readonly state: 'idle' }
  | { readonly state: 'checking' }
  | {
      readonly state: 'downloading'
      /** Bytes received across every file of the model; `totalBytes` is 0 until it is known. */
      readonly loadedBytes: number
      readonly totalBytes: number
    }
  | { readonly state: 'ready' }
  | { readonly state: 'failed'; readonly message: string }
