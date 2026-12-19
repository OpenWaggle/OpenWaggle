import { TIME_UNIT } from '@shared/constants/time'
import { VOICE_MODEL_BASE } from '@shared/types/voice'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useVoiceVisualizer } from 'react-voice-visualizer'
import { useComposerStore } from '@/features/composer/state/composer-store'
import { usePreferencesStore } from '@/features/settings/state'
import { withFinally } from '@/shared/lib/async-outcome'
import { api } from '@/shared/lib/ipc'
import {
  decodeAudioBlob,
  downsampleAudio,
  toPcm16,
  trimSilence,
  WHISPER_TARGET_SAMPLE_RATE,
} from '../lib/voice-utils'
import { useComposerInputGuard } from './useComposerInputGuard'

type VoiceSubmitAction = 'insert' | 'send'
const VOICE_DURATION_PAD_LENGTH = 2

export type VoiceRecorderMode = 'idle' | 'recording' | 'transcribing'
export type VoiceVisualizerControls = ReturnType<typeof useVoiceVisualizer>

interface UseVoiceCaptureOptions {
  readonly disabled?: boolean
  insertText: (text: string) => void
  sendComposed: (text: string) => boolean | Promise<boolean>
  /** When set, stop-and-send inserts the transcript and calls this instead of `sendComposed`. */
  sendAfterInsert?: (() => void) | null
}

export interface VoiceCaptureController {
  canStart: boolean
  clearError: () => void
  elapsedSeconds: number
  error: string | null
  isActive: boolean
  mode: VoiceRecorderMode
  stopAndSend: () => void
  stopCapture: () => void
  toggleVoice: () => void
  visualizerControls: VoiceVisualizerControls
}

function formatVoiceError(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Voice input is unavailable in this environment. Continue by typing your prompt.'
}

interface RecordedBlobTranscription {
  readonly action: VoiceSubmitAction
  readonly isCurrentDraft: () => boolean
  readonly setError: (error: string | null) => void
  readonly insertTranscript: (transcript: string) => void
  readonly sendAfterInsert: (() => void) | null
  readonly sendComposed: (text: string) => boolean | Promise<boolean>
}

/** Transcribes a finished recording and inserts or sends it; kept out of the hook (see `withFinally`). */
async function transcribeRecordedBlob(blob: Blob, input: RecordedBlobTranscription) {
  const { action, isCurrentDraft, setError, insertTranscript, sendAfterInsert } = input
  try {
    const decoded = await decodeAudioBlob(blob)
    if (!isCurrentDraft()) return
    const whisperSamples = downsampleAudio(
      decoded.samples,
      decoded.sampleRate,
      WHISPER_TARGET_SAMPLE_RATE,
    )
    const trimmedSamples = trimSilence(whisperSamples, WHISPER_TARGET_SAMPLE_RATE)
    if (trimmedSamples.length === 0) {
      setError('No speech detected. Try again or continue typing.')
      return
    }

    // Whisper detects no language: left out, the main process uses the system's (#512).
    const language = usePreferencesStore.getState().settings.voiceLanguage
    const result = await api.transcribeVoiceLocal({
      pcm16: toPcm16(trimmedSamples),
      sampleRate: WHISPER_TARGET_SAMPLE_RATE,
      model: VOICE_MODEL_BASE,
      ...(language === null ? {} : { language }),
    })
    if (!isCurrentDraft()) return
    const transcript = result.text.trim()
    if (!transcript) {
      setError('No speech detected. Try again or continue typing.')
      return
    }

    if (action !== 'send') {
      insertTranscript(transcript)
      return
    }
    if (sendAfterInsert) {
      // Editing a queued message: the transcript joins the edit, then the edit is saved.
      insertTranscript(transcript)
      sendAfterInsert()
      return
    }
    const store = useComposerStore.getState()
    const composedText = [store.input.trim(), transcript].filter(Boolean).join(' ')
    const submitted = await input.sendComposed(composedText)
    if (!submitted && isCurrentDraft()) {
      insertTranscript(transcript)
    }
  } catch (transcriptionError) {
    if (isCurrentDraft()) setError(formatVoiceError(transcriptionError))
  }
}

export function useVoiceCapture({
  disabled = false,
  insertText,
  sendComposed,
  sendAfterInsert = null,
}: UseVoiceCaptureOptions) {
  const [error, setError] = useState<string | null>(null)
  const [isTranscribing, setIsTranscribing] = useState(false)
  const [lastElapsedSeconds, setLastElapsedSeconds] = useState(0)

  const pendingSubmitActionRef = useRef<VoiceSubmitAction>('insert')
  const handledBlobRef = useRef<Blob | null>(null)
  const recordingDraftRef = useRef<(() => boolean) | null>(null)
  const captureInputGuard = useComposerInputGuard(disabled)

  const visualizerControls = useVoiceVisualizer({
    shouldHandleBeforeUnload: false,
  })

  const isRecording =
    visualizerControls.isRecordingInProgress || visualizerControls.isProcessingStartRecording
  const mode: VoiceRecorderMode = isTranscribing
    ? 'transcribing'
    : isRecording
      ? 'recording'
      : 'idle'
  const recordingSeconds = Math.floor(
    visualizerControls.recordingTime / TIME_UNIT.MILLISECONDS_PER_SECOND,
  )
  // A stopped recording keeps showing how long it ran.
  if (isRecording && lastElapsedSeconds !== recordingSeconds) {
    setLastElapsedSeconds(recordingSeconds)
  }
  const elapsedSeconds = isRecording ? recordingSeconds : lastElapsedSeconds

  const [shownRecorderError, setShownRecorderError] = useState<Error | null>(null)
  if (shownRecorderError !== visualizerControls.error) {
    setShownRecorderError(visualizerControls.error)
    if (visualizerControls.error) {
      setIsTranscribing(false)
      setError(formatVoiceError(visualizerControls.error))
    }
  }

  function insertTranscriptAtCursor(rawTranscript: string) {
    const transcript = rawTranscript.trim()
    if (!transcript) return

    const store = useComposerStore.getState()
    const currentInput = store.input.trim()
    const needsLeadingSpace = currentInput.length > 0 && !/\s$/.test(currentInput)
    const inserted = `${needsLeadingSpace ? ' ' : ''}${transcript}`

    insertText(inserted)
  }

  const handleRecordedBlob = useEffectEvent(async (blob: Blob, action: VoiceSubmitAction) => {
    const isCurrentDraft = recordingDraftRef.current
    if (!isCurrentDraft?.()) {
      visualizerControls.clearCanvas()
      return
    }
    setIsTranscribing(true)
    setError(null)

    await withFinally(
      () =>
        transcribeRecordedBlob(blob, {
          action,
          isCurrentDraft,
          setError,
          insertTranscript: insertTranscriptAtCursor,
          sendAfterInsert,
          sendComposed,
        }),
      () => {
        visualizerControls.clearCanvas()
        handledBlobRef.current = null
        setIsTranscribing(false)
      },
    )
  })

  useEffect(() => {
    const recordedBlob = visualizerControls.recordedBlob
    if (!recordedBlob || recordedBlob === handledBlobRef.current) return
    handledBlobRef.current = recordedBlob
    void handleRecordedBlob(recordedBlob, pendingSubmitActionRef.current)
  }, [visualizerControls.recordedBlob])

  function startCapture() {
    if (disabled) return
    const isCurrentDraft = captureInputGuard()
    if (!isCurrentDraft()) return
    recordingDraftRef.current = isCurrentDraft
    pendingSubmitActionRef.current = 'insert'
    handledBlobRef.current = null
    setError(null)
    setLastElapsedSeconds(0)
    visualizerControls.clearCanvas()
    visualizerControls.startRecording()
  }

  function stopRecorder(action: VoiceSubmitAction) {
    if (!isRecording) return
    pendingSubmitActionRef.current = action
    visualizerControls.stopRecording()
  }

  function stopCapture() {
    stopRecorder('insert')
  }

  function stopAndSend() {
    stopRecorder('send')
  }

  function toggleVoice() {
    if (mode === 'transcribing') return
    if (isRecording) {
      stopCapture()
      return
    }
    startCapture()
  }

  function clearError() {
    setError(null)
  }

  const controller: VoiceCaptureController = {
    canStart: !disabled && mode === 'idle',
    clearError,
    elapsedSeconds,
    error,
    isActive: mode !== 'idle',
    mode,
    stopAndSend,
    stopCapture,
    toggleVoice,
    visualizerControls,
  }
  return controller
}

export function formatVoiceDuration(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const minutesPart = Math.floor(seconds / TIME_UNIT.SECONDS_PER_MINUTE)
  const secondsPart = seconds % TIME_UNIT.SECONDS_PER_MINUTE
  return `${String(minutesPart)}:${String(secondsPart).padStart(VOICE_DURATION_PAD_LENGTH, '0')}`
}
