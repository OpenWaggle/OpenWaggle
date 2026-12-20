import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { VOICE_MODEL_BASE, type VoiceModelStatus } from '@shared/types/voice'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state/composer-store'
import { usePreferencesStore } from '@/features/settings/state'
import type { VoiceVisualizerControls } from '../../hooks/useVoiceCapture'

const mocks = vi.hoisted(() => ({
  decodeAudioBlob: vi.fn(async () => ({
    durationSeconds: 4,
    sampleRate: 48_000,
    samples: new Float32Array([0.04, 0.32, -0.54, 0.72]),
  })),
  transcribeVoiceLocal: vi.fn(async () => ({ text: 'draft transcript' })),
  getVoiceModelStatus: vi.fn<() => Promise<VoiceModelStatus>>(),
  useVoiceVisualizer: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    transcribeVoiceLocal: mocks.transcribeVoiceLocal,
    getVoiceModelStatus: mocks.getVoiceModelStatus,
  }),
}))

vi.mock('@/features/composer/lib/voice-utils', async () => {
  const actual = await vi.importActual<typeof import('@/features/composer/lib/voice-utils')>(
    '@/features/composer/lib/voice-utils',
  )
  return {
    ...actual,
    decodeAudioBlob: mocks.decodeAudioBlob,
  }
})

vi.mock('react-voice-visualizer', () => ({
  VoiceVisualizer: () => null,
  useVoiceVisualizer: mocks.useVoiceVisualizer,
}))

import { useVoiceCapture } from '../../hooks/useVoiceCapture'
import { settleModelStatus } from './voice-capture.test-support'

function createVisualizerControls() {
  return {
    _setIsProcessingAudioOnComplete: vi.fn(),
    _setIsProcessingOnResize: vi.fn(),
    audioData: new Uint8Array(),
    audioRef: { current: null },
    audioSrc: '',
    bufferFromRecordedBlob: null,
    clearCanvas: vi.fn(),
    currentAudioTime: 0,
    duration: 0,
    error: null,
    formattedDuration: '00:00',
    formattedRecordedAudioCurrentTime: '00:00',
    formattedRecordingTime: '00:00',
    isAvailableRecordedAudio: false,
    isCleared: false,
    isPausedRecordedAudio: false,
    isPausedRecording: false,
    isPreloadedBlob: false,
    isProcessingOnResize: false,
    isProcessingRecordedAudio: false,
    isProcessingStartRecording: false,
    isRecordingInProgress: false,
    mediaRecorder: null,
    recordedBlob: null,
    recordingTime: 0,
    saveAudioFile: vi.fn(),
    setCurrentAudioTime: vi.fn(),
    setPreloadedAudioBlob: vi.fn(),
    startAudioPlayback: vi.fn(),
    startRecording: vi.fn(),
    stopAudioPlayback: vi.fn(),
    stopRecording: vi.fn(),
    togglePauseResume: vi.fn(),
  }
}

/** A recorder whose start and stop act like the library's: stopping leaves a recorded blob. */
function createRecordingVisualizerControls() {
  const controls: VoiceVisualizerControls = createVisualizerControls()
  controls.startRecording = vi.fn(() => {
    controls.isRecordingInProgress = true
    controls.recordingTime = 9000
  })
  controls.stopRecording = vi.fn(() => {
    controls.isRecordingInProgress = false
    controls.recordedBlob = new Blob(['voice'], { type: 'audio/webm' })
  })
  return controls
}

describe('useVoiceCapture', () => {
  let visualizerControls: VoiceVisualizerControls

  beforeEach(() => {
    useComposerStore.setState(useComposerStore.getInitialState())
    usePreferencesStore.setState({ settings: DEFAULT_SETTINGS })
    mocks.decodeAudioBlob.mockClear()
    mocks.transcribeVoiceLocal.mockClear()
    mocks.getVoiceModelStatus.mockReset().mockResolvedValue({ state: 'ready' })
    visualizerControls = createRecordingVisualizerControls()
    mocks.useVoiceVisualizer.mockImplementation(() => visualizerControls)
  })

  async function renderVoiceHook(sendComposed = vi.fn(() => true)) {
    const insertText = vi.fn((text: string) => {
      const store = useComposerStore.getState()
      store.setInput(store.input + text)
    })
    const hook = {
      sendComposed,
      insertText,
      ...renderHook(() =>
        useVoiceCapture({
          insertText,
          sendComposed,
        }),
      ),
    }
    await settleModelStatus()
    return hook
  }

  it('starts recording and exposes the inline recording mode', async () => {
    const hook = await renderVoiceHook()

    act(() => {
      hook.result.current.toggleVoice()
    })
    hook.rerender()

    expect(visualizerControls.startRecording).toHaveBeenCalledOnce()
    expect(hook.result.current.mode).toBe('recording')
    expect(hook.result.current.elapsedSeconds).toBe(9)
  })

  it('cannot start voice capture until the draft is enabled', async () => {
    const insertText = vi.fn()
    const sendComposed = vi.fn(() => true)
    const hook = renderHook(
      ({ disabled }) => useVoiceCapture({ disabled, insertText, sendComposed }),
      { initialProps: { disabled: true } },
    )
    await settleModelStatus()
    act(() => hook.result.current.toggleVoice())
    expect(visualizerControls.startRecording).not.toHaveBeenCalled()
    expect(hook.result.current.canStart).toBe(false)
    hook.rerender({ disabled: false })
    act(() => hook.result.current.toggleVoice())
    expect(visualizerControls.startRecording).toHaveBeenCalledOnce()
  })

  it.each(['disabled', 'new-draft'])('discards pending transcription after %s', async (change) => {
    let finish: (result: { text: string }) => void = () => undefined
    mocks.transcribeVoiceLocal.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const insertText = vi.fn()
    const sendComposed = vi.fn(() => true)
    const hook = renderHook(
      ({ disabled }) => useVoiceCapture({ disabled, insertText, sendComposed }),
      { initialProps: { disabled: false } },
    )
    await settleModelStatus()
    act(() => hook.result.current.toggleVoice())
    hook.rerender({ disabled: false })
    act(() => hook.result.current.stopAndSend())
    hook.rerender({ disabled: false })
    await waitFor(() => expect(mocks.transcribeVoiceLocal).toHaveBeenCalledOnce())
    if (change === 'disabled') hook.rerender({ disabled: true })
    else {
      act(() => {
        useComposerStore.getState().switchScopedDraftContext('next-draft')
      })
    }
    await act(async () => finish({ text: 'do not put this in another draft' }))
    await waitFor(() => expect(hook.result.current.mode).toBe('idle'))
    expect(insertText).not.toHaveBeenCalled()
    expect(sendComposed).not.toHaveBeenCalled()
  })

  // #512: a picked Voice language reaches the transcription; none lets main use the system's.
  it.each([
    { voiceLanguage: null, language: {} },
    { voiceLanguage: 'de', language: { language: 'de' } },
  ] as const)(
    'stops and transcribes into the composer input (voice language $voiceLanguage)',
    async ({ voiceLanguage, language }) => {
      usePreferencesStore.setState({ settings: { ...DEFAULT_SETTINGS, voiceLanguage } })
      const hook = await renderVoiceHook()

      act(() => {
        hook.result.current.toggleVoice()
      })
      hook.rerender()

      act(() => {
        hook.result.current.stopCapture()
      })
      hook.rerender()

      await waitFor(() => expect(hook.result.current.mode).toBe('idle'))
      expect(mocks.transcribeVoiceLocal).toHaveBeenCalledWith({
        pcm16: expect.any(Uint8Array),
        sampleRate: 16_000,
        model: VOICE_MODEL_BASE,
        ...language,
      })
      expect(useComposerStore.getState().input).toBe('draft transcript')
    },
  )

  it('stops and sends the transcript in one action', async () => {
    useComposerStore.setState({ input: 'prefix' })
    const sendComposed = vi.fn(() => true)
    const hook = await renderVoiceHook(sendComposed)

    act(() => {
      hook.result.current.toggleVoice()
    })
    hook.rerender()

    act(() => {
      hook.result.current.stopAndSend()
    })
    hook.rerender()

    await waitFor(() => expect(hook.result.current.mode).toBe('idle'))
    expect(sendComposed).toHaveBeenCalledWith('prefix draft transcript')
  })

  it('in a queued-message edit, inserts the transcript and saves instead of sending', async () => {
    useComposerStore.setState({ input: 'edited' })
    const sendComposed = vi.fn(() => true)
    const sendAfterInsert = vi.fn(() => {
      expect(useComposerStore.getState().input).toBe('edited draft transcript')
    })
    const insertText = vi.fn((text: string) => {
      const store = useComposerStore.getState()
      store.setInput(store.input + text)
    })
    const hook = renderHook(() => useVoiceCapture({ insertText, sendComposed, sendAfterInsert }))
    await settleModelStatus()

    act(() => hook.result.current.toggleVoice())
    hook.rerender()
    act(() => hook.result.current.stopAndSend())
    hook.rerender()

    await waitFor(() => expect(sendAfterInsert).toHaveBeenCalledOnce())
    expect(sendComposed).not.toHaveBeenCalled()
  })

  it('surfaces the no-speech message when transcription is empty', async () => {
    mocks.transcribeVoiceLocal.mockResolvedValueOnce({ text: '   ' })
    const hook = await renderVoiceHook()

    act(() => {
      hook.result.current.toggleVoice()
    })
    hook.rerender()

    act(() => {
      hook.result.current.stopCapture()
    })
    hook.rerender()

    await waitFor(() => expect(hook.result.current.mode).toBe('idle'))
    expect(hook.result.current.error).toBe('No speech detected. Try again or continue typing.')
  })

  it('clears the voice error on dismiss', async () => {
    mocks.transcribeVoiceLocal.mockResolvedValueOnce({ text: '   ' })
    const hook = await renderVoiceHook()

    act(() => {
      hook.result.current.toggleVoice()
    })
    hook.rerender()

    act(() => {
      hook.result.current.stopCapture()
    })
    hook.rerender()

    await waitFor(() => expect(hook.result.current.error).toBeTruthy())

    act(() => {
      hook.result.current.clearError()
    })

    expect(hook.result.current.error).toBeNull()
  })
})
