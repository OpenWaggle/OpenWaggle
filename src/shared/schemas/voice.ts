/** The `voice:transcribe-local` request: the one source of `VoiceTranscriptionRequest`. */
import { AUDIO_RECORDING, AUDIO_SAMPLE_RATE } from '@shared/constants/audio-config'
import { Schema, SchemaCheck } from '@shared/schema'
import { VOICE_MODEL_BASE, VOICE_MODEL_TINY } from '@shared/types/voice'
import { WHISPER_LANGUAGE_CODES } from '@shared/voice-languages'

export const voiceTranscriptionRequestSchema = Schema.Struct({
  pcm16: Schema.Uint8Array.pipe(
    Schema.check(
      Schema.makeFilter((value) => {
        if (value.byteLength <= 0) {
          return 'pcm16 payload is invalid.'
        }
        return value.byteLength <= AUDIO_RECORDING.MAX_PCM16_BYTES || 'pcm16 payload is invalid.'
      }),
    ),
  ),
  sampleRate: Schema.Number.pipe(
    Schema.check(SchemaCheck.int()),
    Schema.check(SchemaCheck.greaterThanOrEqualTo(AUDIO_SAMPLE_RATE.MIN_HZ)),
    Schema.check(SchemaCheck.lessThanOrEqualTo(AUDIO_SAMPLE_RATE.MAX_HZ)),
  ),
  /** The Whisper language to transcribe as; left out, the system's (`voice:get-system-language`). */
  language: Schema.optionalKey(Schema.Literals(WHISPER_LANGUAGE_CODES)),
  model: Schema.optionalKey(Schema.Literals([VOICE_MODEL_TINY, VOICE_MODEL_BASE])),
})
