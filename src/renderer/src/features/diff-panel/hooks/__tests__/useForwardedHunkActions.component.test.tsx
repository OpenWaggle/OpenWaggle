import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { LocalHunkActionHandlers } from '../../lib/hunk-actions-post-render'
import { useForwardedHunkActions } from '../useForwardedHunkActions'

function handlers(onStageHunk: LocalHunkActionHandlers['onStageHunk'], canStage = true) {
  return {
    canStageFile: () => canStage,
    canUnstageFile: () => false,
    canRevertFile: () => true,
    onStageHunk,
    onUnstageHunk: vi.fn(),
    onRevertHunk: vi.fn(),
  } satisfies LocalHunkActionHandlers
}

describe('useForwardedHunkActions', () => {
  it('keeps one identity across new handler objects and calls the latest ones', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { result, rerender } = renderHook(
      (props: { readonly actions: LocalHunkActionHandlers | null }) =>
        useForwardedHunkActions(props.actions),
      { initialProps: { actions: handlers(first) } },
    )
    const initial = result.current

    rerender({ actions: handlers(second, false) })

    expect(result.current).toBe(initial)
    result.current?.onStageHunk('a.ts', 2)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledExactlyOnceWith('a.ts', 2)
    expect(result.current?.canStageFile('a.ts')).toBe(false)
  })

  it('is null without handlers and changes identity when the disabled reason changes', () => {
    const none: { readonly actions: LocalHunkActionHandlers | null } = { actions: null }
    const { result, rerender } = renderHook(
      (props: { readonly actions: LocalHunkActionHandlers | null }) =>
        useForwardedHunkActions(props.actions),
      { initialProps: none },
    )
    expect(result.current).toBeNull()

    rerender({ actions: handlers(vi.fn()) })
    const enabled = result.current
    expect(enabled).not.toBeNull()
    expect(enabled?.disabledReason).toBeUndefined()

    rerender({ actions: { ...handlers(vi.fn()), disabledReason: 'Worker is running' } })
    expect(result.current).not.toBe(enabled)
    expect(result.current?.disabledReason).toBe('Worker is running')
  })
})
