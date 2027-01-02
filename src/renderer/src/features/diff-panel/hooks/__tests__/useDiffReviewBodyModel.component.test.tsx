import type { GitFileDiff } from '@shared/types/git'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useDiffReviewBodyModel } from '../useDiffReviewBodyModel'

vi.mock('@/features/chat/lib', () => ({
  isReportableSendFailure: () => false,
  sendFailureText: () => '',
}))

function file(path: string) {
  return {
    path,
    additions: 1,
    deletions: 0,
    diff: `diff --git a/${path} b/${path}\n+x\n`,
  } satisfies GitFileDiff
}

const FILES = [file('a.ts'), file('b.ts')]

function render(contentKey: string) {
  return renderHook(
    (props: { readonly contentKey: string }) =>
      useDiffReviewBodyModel({
        files: FILES,
        contentKey: props.contentKey,
        reviewComments: [],
        onSetActiveComment: vi.fn(),
        onSendMessage: vi.fn(),
        showToast: vi.fn(),
        remoteThreads: null,
        changeRequestNoun: 'PR',
        changeRequestUrl: null,
      }),
    { initialProps: { contentKey } },
  )
}

describe('useDiffReviewBodyModel scoping', () => {
  it('drops the filter, manual collapse and selection when the content key changes', () => {
    const { result, rerender } = render('session-a')
    act(() => {
      result.current.setFilterQuery('b.ts')
      result.current.toggleFileCollapse('b.ts')
    })
    expect(result.current.filterQuery).toBe('b.ts')
    expect(result.current.collapsedPaths.has('b.ts')).toBe(true)

    rerender({ contentKey: 'session-b' })

    expect(result.current.filterQuery).toBe('')
    expect(result.current.filteredFiles.map((entry) => entry.path)).toEqual(['a.ts', 'b.ts'])
    expect(result.current.collapsedPaths.size).toBe(0)
  })

  it('keeps the state while the content key stays the same', () => {
    const { result, rerender } = render('session-a')
    act(() => {
      result.current.setFilterQuery('a.ts')
    })

    rerender({ contentKey: 'session-a' })

    expect(result.current.filterQuery).toBe('a.ts')
  })
})
