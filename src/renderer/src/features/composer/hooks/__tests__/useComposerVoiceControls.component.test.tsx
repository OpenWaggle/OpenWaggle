import { fireEvent, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceRecorderMode } from '../useVoiceCapture'

const { voiceMock } = vi.hoisted(() => {
  const mock: { mode: VoiceRecorderMode; stopCapture: () => void } = {
    mode: 'idle',
    stopCapture: vi.fn(),
  }
  return { voiceMock: mock }
})

vi.mock('../useVoiceCapture', () => ({
  useVoiceCapture: () => ({ ...voiceMock, isActive: voiceMock.mode !== 'idle' }),
}))

import { useComposerVoiceControls } from '../useComposerVoiceControls'

function renderControls() {
  const submitCurrentDraft = vi.fn()
  const view = renderHook(() =>
    useComposerVoiceControls({
      editorRef: { current: null },
      sendComposed: () => true,
      submitCurrentDraft,
    }),
  )
  return { submitCurrentDraft, view }
}

describe('useComposerVoiceControls Enter', () => {
  beforeEach(() => {
    voiceMock.stopCapture = vi.fn()
  })

  it('stops a recording', () => {
    voiceMock.mode = 'recording'
    const { submitCurrentDraft, view } = renderControls()

    fireEvent.keyDown(document, { key: 'Enter' })

    expect(voiceMock.stopCapture).toHaveBeenCalledOnce()
    expect(submitCurrentDraft).not.toHaveBeenCalled()
    view.unmount()
  })

  it.each(['preparing', 'transcribing'] as const)('sends nothing while %s', (mode) => {
    voiceMock.mode = mode
    const { submitCurrentDraft, view } = renderControls()

    fireEvent.keyDown(document, { key: 'Enter' })

    expect(submitCurrentDraft).not.toHaveBeenCalled()
    expect(voiceMock.stopCapture).not.toHaveBeenCalled()
    view.unmount()
  })
})
