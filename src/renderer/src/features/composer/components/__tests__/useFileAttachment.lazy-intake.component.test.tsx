import type { PreparedAttachment } from '@shared/types/agent'
import { act, renderHook } from '@testing-library/react'
import { fromAny } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerActivityStore } from '@/features/composer/state/composer-activity-store'
import { useComposerStore } from '@/features/composer/state/composer-store'
import { FILE_ATTACHMENT_INTAKE_HOST } from '../../lib/file-attachment-intake-host'

const prepareAttachmentsMock = vi.fn()
const prepareImageAttachmentMock = vi.fn()
const readClipboardImageMock = vi.fn()
const discardPreparedAttachmentMock = vi.fn((..._args: unknown[]) => Promise.resolve())

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    prepareAttachments: (...args: unknown[]) => prepareAttachmentsMock(...args),
    prepareImageAttachment: (...args: unknown[]) => prepareImageAttachmentMock(...args),
    readClipboardImage: (...args: unknown[]) => readClipboardImageMock(...args),
    discardPreparedAttachment: (...args: unknown[]) => discardPreparedAttachmentMock(...args),
  },
}))

import { useFileAttachment } from '../../hooks/useFileAttachment'

function makeAttachment(index: number) {
  return {
    id: `existing-${String(index)}`,
    kind: 'text',
    name: `existing-${String(index)}.txt`,
    path: `/test/project/existing-${String(index)}.txt`,
    mimeType: 'text/plain',
    sizeBytes: 16,
    extractedText: 'text',
  } satisfies PreparedAttachment
}

function createDragEvent(files: File[]) {
  return fromAny<React.DragEvent, unknown>({
    preventDefault: vi.fn(),
    dataTransfer: { types: ['Files'], files },
  })
}

function createClipboardImageEvent() {
  return fromAny<ClipboardEvent, unknown>({
    clipboardData: {
      files: [],
      items: [],
      getData: () => '',
    },
  })
}

describe('useFileAttachment lazy intake concurrency and stale chunk rejection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useComposerStore.setState(useComposerStore.getInitialState())
    useComposerActivityStore.setState(useComposerActivityStore.getInitialState())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Regression guard (PR #713 round 2 P2): two concurrent drops before the lazy intake chunk
  // resolves must read live capacity so both cannot claim the final slot past MAX_ATTACHMENTS.
  it('enforces the 5-attachment cap across concurrent drops while the intake chunk is pending', async () => {
    let releaseChunk: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseChunk = resolve
    })
    const realIntake = await import('../../lib/file-attachment-intake')
    vi.spyOn(FILE_ATTACHMENT_INTAKE_HOST, 'loadIntake').mockImplementation(() =>
      gate.then(() => realIntake),
    )

    let resolveFirstPrepare:
      | ((value: readonly { attachment: PreparedAttachment; fileIndex: number }[]) => void)
      | undefined
    prepareAttachmentsMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFirstPrepare = resolve
        }),
    )

    const existing = [1, 2, 3, 4].map(makeAttachment)
    useComposerStore.setState({
      activeDraftContextKey: 'session:concurrent-drops',
      attachments: existing,
    })

    const setAttachmentError = vi.fn()
    const onToast = vi.fn()
    const addAttachments = vi.fn((added: PreparedAttachment[]) => {
      useComposerStore.getState().addAttachments(added)
    })

    const { result } = renderHook(() =>
      useFileAttachment({
        projectPath: '/test/project',
        attachments: existing,
        preparingPendingCount: 0,
        addAttachments,
        setAttachmentError,
        onToast,
      }),
    )

    const fileA = new File(['a'], 'fifth.txt', { type: 'text/plain' })
    const fileB = new File(['b'], 'sixth.txt', { type: 'text/plain' })

    let firstDrop: Promise<void> | undefined
    let secondDrop: Promise<void> | undefined
    act(() => {
      firstDrop = result.current.handleDrop(createDragEvent([fileA]))
      secondDrop = result.current.handleDrop(createDragEvent([fileB]))
    })

    expect(prepareAttachmentsMock).not.toHaveBeenCalled()

    await act(async () => {
      releaseChunk?.()
      await secondDrop
    })

    expect(prepareAttachmentsMock).toHaveBeenCalledTimes(1)
    expect(prepareAttachmentsMock).toHaveBeenCalledWith('/test/project', [fileA])
    expect(setAttachmentError).toHaveBeenCalledWith('A message can include up to 5 attachments.')

    await act(async () => {
      resolveFirstPrepare?.([{ attachment: makeAttachment(5), fileIndex: 0 }])
      await firstDrop
    })

    expect(useComposerStore.getState().attachments).toHaveLength(5)
  })

  // Regression guard (PR #713 round 2 P2): concurrent drop and clipboard paste while the intake
  // chunk is pending share live slot reservation so total attachments never exceed 5.
  it('enforces the 5-attachment cap across concurrent drop and clipboard paste while the chunk is pending', async () => {
    let releaseChunk: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      releaseChunk = resolve
    })
    const realIntake = await import('../../lib/file-attachment-intake')
    vi.spyOn(FILE_ATTACHMENT_INTAKE_HOST, 'loadIntake').mockImplementation(() =>
      gate.then(() => realIntake),
    )

    let resolveFirstPrepare:
      | ((value: readonly { attachment: PreparedAttachment; fileIndex: number }[]) => void)
      | undefined
    prepareAttachmentsMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFirstPrepare = resolve
        }),
    )

    const existing = [1, 2, 3, 4].map(makeAttachment)
    useComposerStore.setState({
      activeDraftContextKey: 'session:concurrent-drop-paste',
      attachments: existing,
    })

    const setAttachmentError = vi.fn()
    const onToast = vi.fn()
    const addAttachments = vi.fn((added: PreparedAttachment[]) => {
      useComposerStore.getState().addAttachments(added)
    })

    const { result } = renderHook(() =>
      useFileAttachment({
        projectPath: '/test/project',
        attachments: existing,
        preparingPendingCount: 0,
        addAttachments,
        setAttachmentError,
        onToast,
      }),
    )

    const fileA = new File(['a'], 'fifth.txt', { type: 'text/plain' })
    let dropPromise: Promise<void> | undefined
    act(() => {
      dropPromise = result.current.handleDrop(createDragEvent([fileA]))
      expect(result.current.handlePaste(createClipboardImageEvent())).toBe(true)
    })

    await act(async () => {
      releaseChunk?.()
      await Promise.resolve()
    })

    await vi.waitFor(() => {
      expect(setAttachmentError).toHaveBeenCalledWith('A message can include up to 5 attachments.')
    })
    expect(readClipboardImageMock).not.toHaveBeenCalled()

    await act(async () => {
      resolveFirstPrepare?.([{ attachment: makeAttachment(5), fileIndex: 0 }])
      await dropPromise
    })

    expect(useComposerStore.getState().attachments).toHaveLength(5)
  })

  // Regression guard (PR #713 round 2 P3): when the lazy intake chunk rejects after switching
  // drafts, neither error state nor toast should bleed into the newly active draft.
  it.each(['drop', 'picker', 'clipboard'] as const)(
    'suppresses error state and toast when intake chunk import rejects after draft switch (%s)',
    async (trigger) => {
      let rejectChunk: ((reason: Error) => void) | undefined
      vi.spyOn(FILE_ATTACHMENT_INTAKE_HOST, 'loadIntake').mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            rejectChunk = reject
          }),
      )
      useComposerStore.setState({ activeDraftContextKey: 'session:draft-a' })

      const setAttachmentError = vi.fn()
      const onToast = vi.fn()
      const { result } = renderHook(() =>
        useFileAttachment({
          projectPath: '/test/project',
          attachments: [],
          preparingPendingCount: 0,
          addAttachments: vi.fn(),
          setAttachmentError,
          onToast,
        }),
      )

      const file = new File(['x'], 'note.txt', { type: 'text/plain' })
      let pending: Promise<void> | undefined
      act(() => {
        if (trigger === 'drop') {
          pending = result.current.handleDrop(createDragEvent([file]))
          return
        }
        if (trigger === 'picker') {
          pending = result.current.handleAttachFiles(
            fromAny<React.ChangeEvent<HTMLInputElement>, unknown>({
              target: { files: [file], value: 'note.txt' },
            }),
          )
          return
        }
        expect(result.current.handlePaste(createClipboardImageEvent())).toBe(true)
      })

      act(() => {
        useComposerStore.getState().switchScopedDraftContext('session:draft-b')
      })

      await act(async () => {
        rejectChunk?.(new Error('Chunk fetch failed'))
        await pending
        await Promise.resolve()
      })

      expect(setAttachmentError).not.toHaveBeenCalled()
      expect(onToast).not.toHaveBeenCalled()
    },
  )

  it('reports error state and toast when intake chunk import rejects on the active draft', async () => {
    vi.spyOn(FILE_ATTACHMENT_INTAKE_HOST, 'loadIntake').mockRejectedValueOnce(
      new Error('Chunk fetch failed'),
    )
    useComposerStore.setState({ activeDraftContextKey: 'session:active' })

    const setAttachmentError = vi.fn()
    const onToast = vi.fn()
    const { result } = renderHook(() =>
      useFileAttachment({
        projectPath: '/test/project',
        attachments: [],
        preparingPendingCount: 0,
        addAttachments: vi.fn(),
        setAttachmentError,
        onToast,
      }),
    )

    const file = new File(['x'], 'note.txt', { type: 'text/plain' })
    await act(async () => {
      await result.current.handleDrop(createDragEvent([file]))
    })

    expect(setAttachmentError).toHaveBeenCalledWith('Chunk fetch failed')
    expect(onToast).toHaveBeenCalledWith('Chunk fetch failed')
  })
})
