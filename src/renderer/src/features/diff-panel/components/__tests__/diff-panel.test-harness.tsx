import type { GitFileDiff, GitStatusSummary } from '@shared/types/git'
import { type ReactNode, type Ref, useImperativeHandle, useLayoutEffect, useState } from 'react'
import { expect } from 'vitest'
import { Button } from '@/shared/ui/Button'

/**
 * Shared harness for diff-panel component tests.
 *
 * CodeView is a measurement-driven renderer (Shiki, virtualization,
 * ResizeObserver) and does not render meaningfully under jsdom, so it is stubbed
 * to exercise OUR wiring -- items, annotations, and selection plumbing. The real
 * renderer is verified in the Electron app.
 */
export interface StubAnnotation {
  readonly side: string
  readonly lineNumber: number
  readonly metadata?: {
    readonly kind: string
    readonly commentId?: string
    readonly threadId?: string
  }
}

export function StubWorkerPoolContextProvider({ children }: { readonly children: ReactNode }) {
  return children
}

/** What a card's header needs of an item: a diff's name and hunks, or a file's name. */
export interface StubCodeViewItem {
  readonly id: string
  readonly type: 'diff' | 'file'
  readonly fileDiff?: {
    readonly name: string
    readonly hunks?: readonly { readonly additionLines: number; readonly deletionLines: number }[]
  }
  readonly file?: { readonly name: string }
  readonly collapsed?: boolean
  readonly annotations?: readonly StubAnnotation[]
}

function stubItemName(item: StubCodeViewItem) {
  return item.fileDiff?.name ?? item.file?.name ?? ''
}

/** The counts Pierre's header draws for a diff item from its hunks (none for a file item). */
function stubHeaderCounts(item: StubCodeViewItem) {
  if (item.type !== 'diff') return ''
  const hunks = item.fileDiff?.hunks ?? []
  const additions = hunks.reduce((sum, hunk) => sum + hunk.additionLines, 0)
  const deletions = hunks.reduce((sum, hunk) => sum + hunk.deletionLines, 0)
  const shown = [
    deletions > 0 || additions === 0 ? `-${String(deletions)}` : '',
    additions > 0 || deletions === 0 ? `+${String(additions)}` : '',
  ]
  return shown.filter(Boolean).join(' ')
}

export interface StubCodeViewProps {
  ref?: Ref<StubCodeViewHandle>
  items: readonly StubCodeViewItem[]
  renderHeaderPrefix?: (item: StubCodeViewItem) => ReactNode
  renderHeaderFilenameSuffix?: (item: StubCodeViewItem) => ReactNode
  renderHeaderMetadata?: (item: StubCodeViewItem) => ReactNode
  options?: { readonly unsafeCSS?: string }
  // @pierre/diffs 1.6 passes the file diff second and the item third.
  renderAnnotation?: (annotation: StubAnnotation, fileDiff: unknown, item: unknown) => ReactNode
  onSelectedLinesChange?: (selection: {
    id: string
    range: { start: number; end: number; side: string }
  }) => void
}

const STUB_SELECTED_LINE = 8

interface StubCodeViewHandle {
  scrollTo: (target: { readonly id: string }) => void
}

export function StubCodeView({
  ref,
  items,
  renderAnnotation,
  renderHeaderPrefix,
  renderHeaderFilenameSuffix,
  renderHeaderMetadata,
  options,
  onSelectedLinesChange,
}: StubCodeViewProps) {
  const [scrolledItemId, setScrolledItemId] = useState<string | null>(null)
  useImperativeHandle(ref, () => ({ scrollTo: (target) => setScrolledItemId(target.id) }), [])
  // As Pierre's CodeView does: two items of one id take the whole panel down, from the layout
  // effect that hands the items to its instance, so the render that drew them has committed.
  useLayoutEffect(() => {
    const duplicate = items.find(
      (item, index) => items.findIndex((other) => other.id === item.id) < index,
    )
    if (duplicate !== undefined) throw new Error(`CodeView.addItem: duplicate id "${duplicate.id}"`)
  }, [items])
  return (
    <div
      data-scrolled-item-id={scrolledItemId ?? undefined}
      data-unsafe-css={options?.unsafeCSS}
      data-testid="code-view"
    >
      <code data-testid="code-view-ready" />
      {items.map((item) => (
        <div key={item.id} data-collapsed={item.collapsed ? 'true' : 'false'}>
          {/* Pierre's header: prefix, title + suffix slot, counts + metadata slot. */}
          <div data-testid="card-header" data-card-id={item.id}>
            {renderHeaderPrefix?.(item)}
            <span data-testid="card-title">
              {stubItemName(item)} {renderHeaderFilenameSuffix?.(item)}
            </span>{' '}
            <span data-testid="card-metadata">
              {stubHeaderCounts(item)} {renderHeaderMetadata?.(item)}
            </span>
          </div>
          {item.collapsed ? null : (
            <Button
              variant="unstyled"
              type="button"
              onClick={() =>
                onSelectedLinesChange?.({
                  id: item.id,
                  range: {
                    start: STUB_SELECTED_LINE,
                    end: STUB_SELECTED_LINE,
                    side: 'additions',
                  },
                })
              }
            >
              select {stubItemName(item)}
            </Button>
          )}
          {(item.annotations ?? []).map((annotation) => (
            <div
              key={`${annotation.side}:${String(annotation.lineNumber)}:${annotation.metadata?.kind ?? ''}:${annotation.metadata?.commentId ?? annotation.metadata?.threadId ?? ''}`}
            >
              {renderAnnotation?.(annotation, item.fileDiff, item)}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

export const SAMPLE_DIFF = `diff --git a/src/app.ts b/src/app.ts
index 111..222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,8 +1,8 @@
 const one = 1
 const two = 2
 const three = 3
 const four = 4
-const old line = 5
+new line
 const six = 6
 const seven = 7
 const eight = 8`

export function fileDiff(path = 'src/app.ts') {
  return { path, diff: SAMPLE_DIFF, additions: 1, deletions: 1 } satisfies GitFileDiff
}

export function gitStatus(changedFiles: GitStatusSummary['changedFiles']) {
  return {
    branch: 'main',
    additions: 1,
    deletions: 1,
    filesChanged: changedFiles.length,
    changedFiles,
    clean: changedFiles.length === 0,
    ahead: 0,
    behind: 0,
  } satisfies GitStatusSummary
}

/**
 * jsdom lays nothing out, so this pins how a file's note hides its text below one ellipsis of
 * room: the growing wrapper is one line high, wraps and clips; a spacer one line high starts it,
 * and the text, at least 0.75 rem wide and titled with its whole, wraps whole onto the clipped
 * second line when less than that is left. At most its own width, so two notes share the room
 * equally and a short one leaves the rest to the other.
 */
export function hiddenBelowAnEllipsis(text: HTMLElement) {
  const wrapper = text.parentElement?.className.split(' ') ?? []
  expect(wrapper).toEqual(
    expect.arrayContaining(['flex', 'flex-wrap', 'h-lh', 'max-w-max', 'overflow-hidden']),
  )
  expect(text.previousElementSibling).toHaveClass('h-lh')
  expect(text.previousElementSibling).toHaveAttribute('aria-hidden', 'true')
  expect(text).toHaveClass('min-w-3', 'grow', 'basis-0', 'truncate')
  expect(text).toHaveAttribute('title', text.textContent)
}
