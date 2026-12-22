import type { PreparedAttachment } from '@shared/types/agent'
import { act, renderHook } from '@testing-library/react'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  draftActivity,
  preparingAttachmentsIn,
  useComposerActivityStore,
} from '@/features/composer/state/composer-activity-store'
import { useComposerStore } from '@/features/composer/state/composer-store'
import { getSubmitBlock } from '../../hooks/composer-submission-support'
import type { ExtractedVideoKeyframe } from '../../lib/video-keyframe-extraction'

const prepareAttachmentsMock = vi.fn()
const prepareImageAttachmentMock = vi.fn()
const discardAttachmentMock = vi.fn((..._args: unknown[]) => Promise.resolve())
const EMPTY_KEYFRAMES: readonly ExtractedVideoKeyframe[] = []
const extractVideoKeyframesMock = vi.fn((..._args: unknown[]) => Promise.resolve(EMPTY_KEYFRAMES))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    prepareAttachments: (...args: unknown[]) => prepareAttachmentsMock(...args),
    prepareImageAttachment: (...args: unknown[]) => prepareImageAttachmentMock(...args),
    discardAttachment: (...args: unknown[]) => discardAttachmentMock(...args),
  },
}))

vi.mock('../../lib/video-keyframe-extraction', () => ({
  MAX_VIDEO_KEYFRAMES: 4,
  extractVideoKeyframes: (...args: unknown[]) => extractVideoKeyframesMock(...args),
}))

import { useFileAttachment } from '../../hooks/useFileAttachment'

function createParams(overrides: Partial<Parameters<typeof useFileAttachment>[0]> = {}) {
  return {
    projectPath: '/test/project',
    attachments: [],
    preparingPendingCount: 0,
    addAttachments: vi.fn(),
    setAttachmentError: vi.fn(),
    onToast: vi.fn(),
    ...overrides,
  }
}

function createDragEvent(files: File[] = []) {
  return fromAny<React.DragEvent, unknown>({
    preventDefault: vi.fn(),
    dataTransfer: { types: files.length > 0 ? ['Files'] : [], files },
  })
}

describe('useFileAttachment model modality, inputLimits, and video keyframes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useComposerStore.setState(useComposerStore.getInitialState())
  })

  it('refuses image attachments on a text-only model with a clear message naming the model', async () => {
    const params = createParams({
      selectedModelCapabilities: { name: 'DeepSeek Text', input: ['text'] },
    })
    const { result } = renderHook(() => useFileAttachment(params))
    const image = new File(['png'], 'screenshot.png', { type: 'image/png' })

    await act(async () => {
      await result.current.handleDrop(createDragEvent([image]))
    })

    expect(prepareAttachmentsMock).not.toHaveBeenCalled()
    expect(params.setAttachmentError).toHaveBeenCalledWith(
      'DeepSeek Text does not support image attachments.',
    )
  })

  it('enforces declared model inputLimits.images.maxPerMessage when attaching images', async () => {
    const params = createParams({
      selectedModelCapabilities: {
        name: 'Limited Vision',
        input: ['text', 'image'],
        inputLimits: { images: { maxPerMessage: 1 } },
      },
    })
    const { result } = renderHook(() => useFileAttachment(params))
    const first = new File(['a'], 'first.png', { type: 'image/png' })
    const second = new File(['b'], 'second.png', { type: 'image/png' })

    await act(async () => {
      await result.current.handleDrop(createDragEvent([first, second]))
    })

    expect(prepareAttachmentsMock).not.toHaveBeenCalled()
    expect(params.setAttachmentError).toHaveBeenCalledWith(
      'Limited Vision accepts at most 1 image per message.',
    )
  })

  it('extracts JPEG keyframes for playable videos on image-capable models and attaches them alongside the video', async () => {
    const videoAttachment = {
      id: 'video-1',
      kind: 'file' as const,
      name: 'demo.mp4',
      path: '/test/project/demo.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 2_000_000,
      extractedText: '',
    }
    const frameAttachment = {
      id: 'frame-1',
      kind: 'image' as const,
      name: 'demo-frame-1.jpg',
      path: '/tmp/demo-frame-1.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 1024,
      extractedText: '',
    }
    prepareAttachmentsMock.mockResolvedValue([{ attachment: videoAttachment, fileIndex: 0 }])
    extractVideoKeyframesMock.mockResolvedValueOnce([
      { name: 'demo-frame-1.jpg', bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg' },
    ])
    prepareImageAttachmentMock.mockResolvedValueOnce(frameAttachment)

    const videoFile = new File(['mp4'], 'demo.mp4', { type: 'video/mp4' })
    const params = createParams({
      selectedModelCapabilities: {
        name: 'Vision Model',
        input: ['text', 'image'],
        inputLimits: { images: { maxPerMessage: 2 } },
      },
    })
    const { result } = renderHook(() => useFileAttachment(params))

    await act(async () => {
      await result.current.handleDrop(createDragEvent([videoFile]))
    })

    expect(extractVideoKeyframesMock).toHaveBeenCalledWith(videoFile, 2)
    expect(prepareImageAttachmentMock).toHaveBeenCalledWith(
      new Uint8Array([1, 2, 3]),
      'demo-frame-1.jpg',
      'image/jpeg',
    )
    expect(params.addAttachments).toHaveBeenCalledWith([videoAttachment, frameAttachment])
  })

  it('attaches the video file alone on a text-only model without extracting keyframes', async () => {
    const videoAttachment = {
      id: 'video-2',
      kind: 'file' as const,
      name: 'demo.mp4',
      path: '/test/project/demo.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 2_000_000,
      extractedText: '',
    }
    prepareAttachmentsMock.mockResolvedValue([{ attachment: videoAttachment, fileIndex: 0 }])
    const videoFile = new File(['mp4'], 'demo.mp4', { type: 'video/mp4' })
    const params = createParams({
      selectedModelCapabilities: { name: 'Text Only', input: ['text'] },
    })
    const { result } = renderHook(() => useFileAttachment(params))

    await act(async () => {
      await result.current.handleDrop(createDragEvent([videoFile]))
    })

    expect(extractVideoKeyframesMock).not.toHaveBeenCalled()
    expect(params.addAttachments).toHaveBeenCalledWith([videoAttachment])
    expect(params.setAttachmentError).not.toHaveBeenCalledWith(expect.any(String))
  })

  it('blocks submission when switching to a model that cannot accept attached images or exceeds inputLimits', () => {
    const image = fromPartial<PreparedAttachment>({
      id: 'img-1',
      kind: 'image',
      name: 'shot.png',
      sizeBytes: 1024,
      extractedText: '',
    })
    expect(
      getSubmitBlock({
        payload: { text: 'check', attachments: [image] },
        requiresText: false,
        selectedModel: 'openai/text-only',
        selectedModelCapabilities: { name: 'Text Only', input: ['text'] },
      }),
    ).toEqual({ type: 'toast', message: 'Text Only does not support image attachments.' })

    expect(
      getSubmitBlock({
        payload: { text: 'check', attachments: [image, { ...image, id: 'img-2' }] },
        requiresText: false,
        selectedModel: 'openai/limited',
        selectedModelCapabilities: {
          name: 'Limited Vision',
          input: ['text', 'image'],
          inputLimits: { images: { maxPerMessage: 1 } },
        },
      }),
    ).toEqual({
      type: 'toast',
      message: 'Limited Vision accepts at most 1 image per message.',
    })
  })

  // Review finding: video keyframe extraction must stay wrapped inside trackAttachmentPreparation
  // so attachment slots stay held and submission waits until keyframes finish landing.
  it('keeps attachment preparation active while video keyframes are still extracting', async () => {
    useComposerStore.setState({ activeDraftContextKey: 'session:video-test' })
    const videoAttachment = {
      id: 'video-pending',
      kind: 'file' as const,
      name: 'demo.mp4',
      path: '/test/project/demo.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 2_000_000,
      extractedText: '',
    }
    const frameAttachment = {
      id: 'frame-pending',
      kind: 'image' as const,
      name: 'demo-frame-1.jpg',
      path: '/tmp/demo-frame-1.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 1024,
      extractedText: '',
    }
    prepareAttachmentsMock.mockResolvedValue([{ attachment: videoAttachment, fileIndex: 0 }])
    let resolveKeyframes: ((frames: readonly ExtractedVideoKeyframe[]) => void) | undefined
    extractVideoKeyframesMock.mockImplementationOnce(
      () =>
        new Promise<readonly ExtractedVideoKeyframe[]>((resolve) => {
          resolveKeyframes = resolve
        }),
    )
    prepareImageAttachmentMock.mockResolvedValueOnce(frameAttachment)

    const videoFile = new File(['mp4'], 'demo.mp4', { type: 'video/mp4' })
    const params = createParams({
      selectedModelCapabilities: { name: 'Vision Model', input: ['text', 'image'] },
    })
    const { result } = renderHook(() => useFileAttachment(params))

    let dropPromise: Promise<void> | undefined
    act(() => {
      dropPromise = result.current.handleDrop(createDragEvent([videoFile]))
    })
    await vi.waitFor(() => {
      expect(extractVideoKeyframesMock).toHaveBeenCalledOnce()
    })

    expect(draftActivity('session:video-test').preparingAttachments).toBe(1)
    expect(
      preparingAttachmentsIn(useComposerActivityStore.getState().preparing, 'session:video-test'),
    ).toHaveLength(1)

    await act(async () => {
      resolveKeyframes?.([
        { name: 'demo-frame-1.jpg', bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg' },
      ])
      await dropPromise
    })

    expect(draftActivity('session:video-test').preparingAttachments).toBe(0)
    expect(
      preparingAttachmentsIn(useComposerActivityStore.getState().preparing, 'session:video-test'),
    ).toHaveLength(0)
    expect(params.addAttachments).toHaveBeenCalledWith([videoAttachment, frameAttachment])
  })
})
