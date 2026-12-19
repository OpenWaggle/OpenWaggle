import type { WhisperLanguageCode } from '../voice-languages'
import type { VoiceModelStatus, VoiceTranscriptionRequest, VoiceTranscriptionResult } from './voice'

/** Voice input: local transcription and the voice model it needs (#464, #512). */
export interface IpcVoiceInvokeChannelMap {
  'voice:transcribe-local': {
    args: [payload: VoiceTranscriptionRequest]
    return: VoiceTranscriptionResult
  }
  /** The voice language before the person picks one: the system's, when Whisper supports it. */
  'voice:get-system-language': {
    args: []
    return: WhisperLanguageCode
  }
  /** Where the voice model stands; changes arrive as `voice:model-status-changed`. */
  'voice:get-model-status': {
    args: []
    return: VoiceModelStatus
  }
  /**
   * Starts checking for and downloading the voice model unless that is under way or done; after a
   * failure it starts again (Retry). Answers the status it leaves.
   */
  'voice:prepare-model': {
    args: []
    return: VoiceModelStatus
  }
}
