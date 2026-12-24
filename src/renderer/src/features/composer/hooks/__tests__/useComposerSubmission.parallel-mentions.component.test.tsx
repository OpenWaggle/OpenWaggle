import type { LexicalEditor } from 'lexical'
import type { RefObject } from 'react'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EMPTY_PARALLEL_WAGGLE_DRAFT } from '../../lib/parallel-waggle-draft'
import { useComposerStore } from '../../state/composer-store'
import { useComposerSubmission } from '../useComposerSubmission'

const URL = 'https://github.com/acme/app/pull/12'

const mocks = vi.hoisted(() => ({
  linkMentionedChangeRequests: vi.fn(),
  submitParallel: vi.fn(),
}))

// The `#` chips the editor holds; the editor itself is not under test.
vi.mock('../../lib/change-request-mention-links', () => ({
  mentionedChangeRequestUrls: () => [URL],
  linkMentionedChangeRequests: mocks.linkMentionedChangeRequests,
}))

vi.mock('../useParallelWaggleSubmit', () => ({
  useParallelWaggleSubmit: () => mocks.submitParallel,
}))

vi.mock('../useComposerModel', () => ({
  useComposerModel: () => ({ model: 'openai/test-model', isSessionModel: true }),
}))

function renderSubmission() {
  const editorRef: RefObject<LexicalEditor | null> = { current: null }
  return renderHook(() =>
    useComposerSubmission({
      openParallelWaggleGroup: undefined,
      onSend: vi.fn(),
      onEnqueue: vi.fn(),
      isLoading: false,
      requiresText: true,
      clearOnSubmit: true,
      recordHistory: false,
      allowEnqueue: true,
      editorRef,
      projectPath: '/repo',
      attachments: [],
      hasPreparingTextAttachment: false,
    }),
  )
}

beforeEach(() => {
  mocks.linkMentionedChangeRequests.mockReset()
  mocks.submitParallel.mockReset()
  useComposerStore.setState(useComposerStore.getInitialState())
  useComposerStore.setState({ parallelWaggle: EMPTY_PARALLEL_WAGGLE_DRAFT })
})

describe('a Parallel Waggle send with `#` mentions', () => {
  it('links them once the group started, to the Session the composer showed', () => {
    const started = Promise.resolve(true)
    mocks.submitParallel.mockReturnValue(started)
    const { result } = renderSubmission()

    act(() => {
      void result.current.handleSubmit(`Review ${URL}`)
    })

    expect(mocks.linkMentionedChangeRequests).toHaveBeenCalledWith([URL], started, {
      shownOnly: true,
    })
  })

  it('links nothing when the send was refused before it left', () => {
    mocks.submitParallel.mockReturnValue(false)
    const { result } = renderSubmission()

    act(() => {
      void result.current.handleSubmit(`Review ${URL}`)
    })

    expect(mocks.linkMentionedChangeRequests).not.toHaveBeenCalled()
  })
})
