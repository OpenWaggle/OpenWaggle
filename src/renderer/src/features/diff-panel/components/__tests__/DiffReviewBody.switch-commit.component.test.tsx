import { render } from '@testing-library/react'
import { Profiler } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DiffReviewBody } from '../DiffReviewBody'
import { fileDiff } from './diff-panel.test-harness'

vi.mock('@pierre/diffs/react', async () => ({
  CodeView: (await import('./diff-panel.test-harness')).StubCodeView,
  WorkerPoolContextProvider: (await import('./diff-panel.test-harness'))
    .StubWorkerPoolContextProvider,
  useWorkerPool: () => undefined,
}))

const SESSION_A = { contentKey: '/worktree-a\u0000unstaged', files: [fileDiff('alpha.ts')] }
const SESSION_B = { contentKey: '/worktree-b\u0000unstaged', files: [fileDiff('beta.ts')] }

function body(session: typeof SESSION_A) {
  return (
    <DiffReviewBody
      diff={{
        files: session.files,
        isLoading: false,
        loadError: null,
        onRetryLoad: vi.fn(),
        contentKey: session.contentKey,
        untrackedNotListed: 0,
        untrackedUnavailable: false,
      }}
      onSendMessage={vi.fn()}
      onFileClick={vi.fn()}
      reviewKeys={{ reviewKey: session.contentKey, keyForSession: (id) => id }}
    />
  )
}

/** What each commit put on screen: the cards' files and the navigator's rows. */
function recordCommits() {
  const commits: { cards: string[]; navigator: string[] }[] = []
  const onRender = () => {
    commits.push({
      cards: [...document.querySelectorAll('[data-card-id]')].map(
        (card) => card.getAttribute('data-card-id')?.replace(/^diff:/, '') ?? '',
      ),
      navigator: [
        ...document.querySelectorAll('[data-navigator-virtual-space] [role="treeitem"]'),
      ].map((row) => row.textContent ?? ''),
    })
  }
  return { commits, onRender }
}

describe('the Changes navigator on a Session switch', () => {
  /*
   * QA round 16: for 2 or 3 frames after a Session switch the cards showed the new Session's files
   * beside the navigator of the old one.
   */
  it('lists the files of the cards beside it in every commit', () => {
    const { commits, onRender } = recordCommits()
    const view = render(
      <Profiler id="changes" onRender={onRender}>
        {body(SESSION_A)}
      </Profiler>,
    )
    commits.length = 0

    view.rerender(
      <Profiler id="changes" onRender={onRender}>
        {body(SESSION_B)}
      </Profiler>,
    )

    expect(commits.length).toBeGreaterThan(0)
    for (const commit of commits) {
      expect(commit.cards).toEqual(['beta.ts'])
      expect(commit.navigator.join(' ')).not.toContain('alpha.ts')
    }
    expect(commits.at(-1)?.navigator.join(' ')).toContain('beta.ts')
  })
})
