import type { GitFileDiff } from '@shared/types/git'
import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ReviewAnnotation } from '../../lib/code-view-items'
import { useProgressiveCodeViewItems } from '../useProgressiveCodeViewItems'

const NO_ANNOTATIONS: ReadonlyMap<string, readonly ReviewAnnotation[]> = new Map()

function changedFile(index: number, line = 'const current = 2') {
  const path = `src/file-${String(index)}.ts`
  return {
    path,
    additions: 1,
    deletions: 1,
    diff: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-const previous = 1\n+${line}\n`,
  } satisfies GitFileDiff
}

function renderItems(files: readonly GitFileDiff[], contentKey = 'scope') {
  return renderHook(
    (props: { files: readonly GitFileDiff[]; contentKey: string }) =>
      useProgressiveCodeViewItems(props.files, NO_ANNOTATIONS, props.contentKey),
    { initialProps: { files, contentKey } },
  )
}

function largeDiff(line?: string) {
  return Array.from({ length: 9 }, (_, index) => changedFile(index, line))
}

/** A refresh re-prepares the files it changed, and only those, without an empty frame. */
describe('progressive items across a refresh', () => {
  it('keeps the items of unchanged files, so Pierre re-renders only the changed one', () => {
    const files = [0, 1, 2].map((index) => changedFile(index))
    const view = renderItems(files)
    const before = view.result.current.items ?? []
    expect(before).toHaveLength(3)

    view.rerender({
      files: files.map((file, index) => (index === 1 ? changedFile(1, 'const edited = 3') : file)),
      contentKey: 'scope',
    })

    const after = view.result.current.items ?? []
    expect(after[0]).toBe(before[0])
    expect(after[1]).not.toBe(before[1])
    expect(after[2]).toBe(before[2])
  })

  it('shows the last prepared diff while a large refresh is prepared, never another scope’s', async () => {
    const files = Array.from({ length: 9 }, (_, index) => changedFile(index))
    const view = renderItems(files)
    await waitFor(() => expect(view.result.current.preparationComplete).toBe(true))
    const prepared = view.result.current.items

    const edited = Array.from({ length: 9 }, (_, index) =>
      changedFile(index, `const v${String(index)} = 0`),
    )
    view.rerender({ files: edited, contentKey: 'scope' })
    expect(view.result.current.items).toBe(prepared)
    await waitFor(() => expect(view.result.current.items).toHaveLength(9))
    await waitFor(() => expect(view.result.current.items).not.toBe(prepared))

    view.rerender({ files, contentKey: 'another scope' })
    expect(view.result.current.items).not.toBe(prepared)
    expect(view.result.current.preparationComplete).toBe(false)
  })

  /*
   * The diff loader hands a new scope its own files in the render its key changes, so this covers
   * a producer that lags by a render: files that arrived under another key must not be
   * remembered, and shown, as the new scope's diff.
   */
  it('never shows the previous scope’s files under a newly selected scope', async () => {
    const working = [changedFile(100)]
    const view = renderItems(working, 'unstaged')
    expect(view.result.current.items).toHaveLength(1)

    view.rerender({ files: working, contentKey: 'branch' })
    const branch = Array.from({ length: 9 }, (_, index) => changedFile(index))
    view.rerender({ files: branch, contentKey: 'branch' })

    expect(view.result.current.preparedPaths.has('src/file-100.ts')).toBe(false)
    await waitFor(() => expect(view.result.current.items).toHaveLength(9))
  })

  it('shows the first batches of a large first load instead of waiting for all of it', async () => {
    const shownCounts: number[] = []
    const noFiles: readonly GitFileDiff[] = []
    const view = renderHook(
      (props: { files: readonly GitFileDiff[] }) => {
        const prepared = useProgressiveCodeViewItems(props.files, NO_ANNOTATIONS, 'scope')
        shownCounts.push(prepared.items?.length ?? 0)
        return prepared
      },
      { initialProps: { files: noFiles } },
    )
    view.rerender({ files: largeDiff() })

    await waitFor(() => expect(view.result.current.items).toHaveLength(9))
    // The first slice is a single file, published before the rest are parsed.
    expect(shownCounts).toContain(1)
  })

  /* A diff that went empty (the agent committed) must not come back while the next one prepares. */
  it('forgets a diff that went empty', async () => {
    const view = renderItems(largeDiff(), 'scope')
    await waitFor(() => expect(view.result.current.preparationComplete).toBe(true))
    const committed = view.result.current.items

    view.rerender({ files: [], contentKey: 'scope' })
    view.rerender({ files: largeDiff('const next = 4'), contentKey: 'scope' })

    expect(view.result.current.items).not.toBe(committed)
    expect(view.result.current.preparationComplete).toBe(false)
    await waitFor(() => expect(view.result.current.items).toHaveLength(9))
  })
})
