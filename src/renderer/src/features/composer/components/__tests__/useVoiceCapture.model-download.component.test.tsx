import type { VoiceModelStatus } from '@shared/types/voice'
import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerStore } from '@/features/composer/state/composer-store'
import type { VoiceVisualizerControls } from '../../hooks/useVoiceCapture'

const mocks = vi.hoisted(() => ({
  decodeAudioBlob: vi.fn(async () => ({
    durationSeconds: 4,
    sampleRate: 48_000,
    samples: new Float32Array([0.04, 0.32, -0.54, 0.72]),
  })),
  transcribeVoiceLocal: vi.fn(async () => ({ text: 'draft transcript' })),
  getVoiceModelStatus: vi.fn<() => Promise<VoiceModelStatus>>(),
  prepareVoiceModel: vi.fn<() => Promise<VoiceModelStatus>>(),
  onVoiceModelStatus: vi.fn<(listener: (status: VoiceModelStatus) => void) => () => void>(),
  useVoiceVisualizer: vi.fn(),
}))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi({
    transcribeVoiceLocal: mocks.transcribeVoiceLocal,
    getVoiceModelStatus: mocks.getVoiceModelStatus,
    prepareVoiceModel: mocks.prepareVoiceModel,
    onVoiceModelStatus: mocks.onVoiceModelStatus,
  }),
}))

vi.mock('@/features/composer/lib/voice-utils', async () => {
  const actual = await vi.importActual<typeof import('@/features/composer/lib/voice-utils')>(
    '@/features/composer/lib/voice-utils',
  )
  return { ...actual, decodeAudioBlob: mocks.decodeAudioBlob }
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

/** What main broadcasts as `voice:model-status-changed`. */
const modelStatusListeners = new Set<(status: VoiceModelStatus) => void>()

function broadcastModelStatus(status: VoiceModelStatus) {
  act(() => {
    for (const listener of modelStatusListeners) listener(status)
  })
}

let visualizerControls: VoiceVisualizerControls

beforeEach(() => {
  useComposerStore.setState(useComposerStore.getInitialState())
  mocks.transcribeVoiceLocal.mockClear()
  modelStatusListeners.clear()
  mocks.getVoiceModelStatus.mockReset().mockResolvedValue({ state: 'ready' })
  mocks.prepareVoiceModel.mockReset().mockResolvedValue({ state: 'ready' })
  mocks.onVoiceModelStatus.mockReset().mockImplementation((listener) => {
    modelStatusListeners.add(listener)
    return () => modelStatusListeners.delete(listener)
  })
  visualizerControls = createRecordingVisualizerControls()
  mocks.useVoiceVisualizer.mockImplementation(() => visualizerControls)
})

async function renderVoiceHook() {
  const insertText = vi.fn()
  const sendComposed = vi.fn(() => true)
  const hook = renderHook(() => useVoiceCapture({ insertText, sendComposed }))
  await settleModelStatus()
  return hook
}

// #464: the first voice input looked frozen while the model downloaded unseen.
describe('before the voice model is downloaded', () => {
  const downloading: VoiceModelStatus = { state: 'downloading', loadedBytes: 42, totalBytes: 100 }
  const failed: VoiceModelStatus = { state: 'failed', message: "Couldn't download the model." }

  it('shows the download and starts recording once the model is ready', async () => {
    mocks.getVoiceModelStatus.mockResolvedValue(downloading)
    mocks.prepareVoiceModel.mockResolvedValue(downloading)
    const hook = await renderVoiceHook()

    act(() => hook.result.current.toggleVoice())
    await settleModelStatus()

    expect(hook.result.current.mode).toBe('preparing')
    expect(hook.result.current.modelStatus).toEqual(downloading)
    expect(mocks.prepareVoiceModel).toHaveBeenCalledOnce()
    expect(visualizerControls.startRecording).not.toHaveBeenCalled()

    broadcastModelStatus({ state: 'ready' })
    hook.rerender()

    expect(visualizerControls.startRecording).toHaveBeenCalledOnce()
    expect(hook.result.current.mode).toBe('recording')
  })

  it('stops waiting when pressed again, while the download goes on', async () => {
    mocks.getVoiceModelStatus.mockResolvedValue(downloading)
    mocks.prepareVoiceModel.mockResolvedValue(downloading)
    const hook = await renderVoiceHook()

    act(() => hook.result.current.toggleVoice())
    act(() => hook.result.current.toggleVoice())
    broadcastModelStatus({ state: 'ready' })

    expect(hook.result.current.mode).toBe('idle')
    expect(visualizerControls.startRecording).not.toHaveBeenCalled()
  })

  it.each([
    { when: 'before the press', before: failed },
    { when: 'while waiting', before: downloading },
  ])('shows a download that failed $when, with Retry', async ({ before }) => {
    mocks.getVoiceModelStatus.mockResolvedValue(before)
    mocks.prepareVoiceModel.mockResolvedValue(before)
    const hook = await renderVoiceHook()

    act(() => hook.result.current.toggleVoice())
    await settleModelStatus()
    if (before.state !== 'failed') broadcastModelStatus(failed)

    expect(hook.result.current.mode).toBe('idle')
    expect(hook.result.current.error).toBe("Couldn't download the model.")
    expect(visualizerControls.startRecording).not.toHaveBeenCalled()
    // A failed download does not start again on its own, not even on a press.
    expect(mocks.prepareVoiceModel).toHaveBeenCalledTimes(before.state === 'failed' ? 0 : 1)

    mocks.prepareVoiceModel.mockResolvedValue({ state: 'checking' })
    act(() => hook.result.current.retryModelDownload?.())
    await settleModelStatus()

    expect(hook.result.current.error).toBeNull()
    expect(hook.result.current.mode).toBe('preparing')
    broadcastModelStatus({ state: 'ready' })
    expect(visualizerControls.startRecording).toHaveBeenCalledOnce()
  })

  it('offers no Retry for other voice errors', async () => {
    mocks.transcribeVoiceLocal.mockResolvedValueOnce({ text: '   ' })
    const hook = await renderVoiceHook()

    act(() => hook.result.current.toggleVoice())
    hook.rerender()
    act(() => hook.result.current.stopCapture())
    hook.rerender()

    await waitFor(() => expect(hook.result.current.error).toBeTruthy())
    expect(hook.result.current.retryModelDownload).toBeNull()
  })
})
