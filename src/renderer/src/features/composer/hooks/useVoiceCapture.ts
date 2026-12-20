import { TIME_UNIT } from '@shared/constants/time'
import { VOICE_MODEL_BASE, type VoiceModelStatus } from '@shared/types/voice'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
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
import { useVoiceModelGate } from './useVoiceModelGate'

type VoiceSubmitAction = 'insert' | 'send'
const VOICE_DURATION_PAD_LENGTH = 2

interface VoiceError {
  readonly message: string
  /** The voice model's download failed, so the error offers Retry (#464). */
  readonly modelDownloadFailed: boolean
}

/** `preparing`: voice input waits for the voice model's download (#464). */
export type VoiceRecorderMode = 'idle' | 'preparing' | 'recording' | 'transcribing'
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
  /** The voice model's download, which `preparing` shows. */
  modelStatus: VoiceModelStatus
  /** Starts the failed voice model download again, when that is what `error` says. */
  retryModelDownload: (() => void) | null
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
  const [voiceError, setVoiceError] = useState<VoiceError | null>(null)
  const setError = (message: string | null) =>
    setVoiceError(message === null ? null : { message, modelDownloadFailed: false })
  const modelGate = useVoiceModelGate({
    onFailed: (message) => setVoiceError({ message, modelDownloadFailed: true }),
  })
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
  const mode = recorderMode({ isTranscribing, isRecording, waitingForModel: modelGate.waiting })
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

  function beginRecording(isCurrentDraft: () => boolean) {
    if (!isCurrentDraft()) return
    recordingDraftRef.current = isCurrentDraft
    pendingSubmitActionRef.current = 'insert'
    handledBlobRef.current = null
    setError(null)
    setLastElapsedSeconds(0)
    visualizerControls.clearCanvas()
    visualizerControls.startRecording()
  }

  // A start that waited for the voice model runs with the recorder of the latest render.
  const beginRecordingRef = useRef(beginRecording)
  useLayoutEffect(() => {
    beginRecordingRef.current = beginRecording
  })

  function captureDraft() {
    if (disabled) return null
    const isCurrentDraft = captureInputGuard()
    return isCurrentDraft() ? isCurrentDraft : null
  }

  function startCapture() {
    const isCurrentDraft = captureDraft()
    if (!isCurrentDraft) return
    setError(null)
    modelGate.request(() => beginRecordingRef.current(isCurrentDraft))
  }

  function retryModelDownload() {
    const isCurrentDraft = captureDraft()
    if (!isCurrentDraft) return
    setError(null)
    modelGate.retry(() => beginRecordingRef.current(isCurrentDraft))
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
    if (mode === 'preparing') {
      modelGate.cancel()
      return
    }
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
    error: voiceError?.message ?? null,
    isActive: mode !== 'idle',
    mode,
    modelStatus: modelGate.status,
    retryModelDownload: voiceError?.modelDownloadFailed ? retryModelDownload : null,
    stopAndSend,
    stopCapture,
    toggleVoice,
    visualizerControls,
  }
  return controller
}

function recorderMode(input: {
  readonly isTranscribing: boolean
  readonly isRecording: boolean
  readonly waitingForModel: boolean
}) {
  if (input.isTranscribing) return 'transcribing' satisfies VoiceRecorderMode
  if (input.isRecording) return 'recording' satisfies VoiceRecorderMode
  if (input.waitingForModel) return 'preparing' satisfies VoiceRecorderMode
  return 'idle' satisfies VoiceRecorderMode
}

export function formatVoiceDuration(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const minutesPart = Math.floor(seconds / TIME_UNIT.SECONDS_PER_MINUTE)
  const secondsPart = seconds % TIME_UNIT.SECONDS_PER_MINUTE
  return `${String(minutesPart)}:${String(secondsPart).padStart(VOICE_DURATION_PAD_LENGTH, '0')}`
}
