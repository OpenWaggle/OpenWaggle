import { CodeView as PierreCodeView } from '@pierre/diffs'
import { CodeView } from '@pierre/diffs/react'
import type { GitFileDiff } from '@shared/types/git'
import { render, screen, waitFor } from '@testing-library/react'
import { Component, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReviewAnnotation } from '../../lib/code-view-items'
import { useProgressiveCodeViewItems } from '../useProgressiveCodeViewItems'

const NO_ANNOTATIONS: ReadonlyMap<string, readonly ReviewAnnotation[]> = new Map()
const OPTIONS = { theme: 'github-dark', diffStyle: 'unified' } as const

/** One checkout's binary data/new.bin, changed in place: its card has no lines. */
function binaryChange(before: string, after: string) {
  return {
    path: 'data/new.bin',
    additions: 0,
    deletions: 0,
    omitted: 'binary',
    diff: `diff --git a/data/new.bin b/data/new.bin\nindex ${before}..${after} 100644\nBinary files a/data/new.bin and b/data/new.bin differ\n`,
  } satisfies GitFileDiff
}

const SESSION_A = { key: 'session-a', files: [binaryChange('1a2b3c4', '5d6e7f8')] }
const SESSION_B = { key: 'session-b', files: [binaryChange('9a8b7c6', '5f4e3d2')] }

interface SessionDiff {
  readonly key: string
  readonly files: readonly GitFileDiff[]
}

class PanelErrorBoundary extends Component<{ readonly children: ReactNode }, { error?: string }> {
  override state: { error?: string } = {}
  static getDerivedStateFromError(error: unknown) {
    return { error: String(error) }
  }
  override render() {
    return this.state.error === undefined ? (
      this.props.children
    ) : (
      <p role="alert">{this.state.error}</p>
    )
  }
}

function PierreView({ session }: { readonly session: SessionDiff }) {
  const { items } = useProgressiveCodeViewItems(session.files, NO_ANNOTATIONS, session.key)
  return items ? <CodeView items={items} options={OPTIONS} disableWorkerPool /> : null
}

function panel(session: SessionDiff) {
  return (
    <PanelErrorBoundary>
      <PierreView session={session} />
    </PanelErrorBoundary>
  )
}

describe('a card without lines at the same path in two Sessions', () => {
  afterEach(() => vi.restoreAllMocks())

  it('switches between them without reusing the layout Pierre prepared for the other file', async () => {
    const setItems = vi.spyOn(PierreCodeView.prototype, 'setItems')
    const view = render(panel(SESSION_A))
    // Each Session's items reach Pierre once; a switch is done when the other Session's have.
    const switchTo = async (session: SessionDiff, published: number) => {
      view.rerender(panel(session))
      await waitFor(() => {
        expect(screen.queryByRole('alert')?.textContent).toBeUndefined()
        expect(setItems.mock.calls.length).toBeGreaterThanOrEqual(published)
      })
      expect(view.container.querySelector('diffs-container')).not.toBeNull()
    }

    await waitFor(() => expect(view.container.querySelector('diffs-container')).not.toBeNull())
    await switchTo(SESSION_B, 2)
    await switchTo(SESSION_A, 3)
    await switchTo(SESSION_B, 4)
  })
})
