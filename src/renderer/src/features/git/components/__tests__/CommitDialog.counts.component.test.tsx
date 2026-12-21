import type { GitStatusSummary } from '@shared/types/git'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CommitDialog } from '../CommitDialog'

vi.mock('@/shared/hooks/useEscapeHotkey', () => ({
  useEscapeHotkey: vi.fn(),
}))

function changed(path: string, additions: number, deletions: number) {
  return { path, status: 'modified', staged: false, unstaged: true, additions, deletions } as const
}

const STATUS = {
  branch: 'main',
  additions: 5,
  deletions: 3,
  filesChanged: 3,
  changedFiles: [
    changed('src/both.ts', 3, 1),
    changed('src/added.ts', 2, 0),
    changed('src/gone.ts', 0, 2),
  ],
  clean: false,
  ahead: 0,
  behind: 0,
} satisfies GitStatusSummary

describe('the counts in the commit dialog', () => {
  /*
   * The commit dialog wrote "+3 / -1" where every other place that shows a changed file's counts
   * (the navigator, the chat card, the Turn picker) writes "+3 -1".
   */
  it('reads +a -d, for each file and for the total', () => {
    render(
      <CommitDialog
        projectPath="/repo"
        status={STATUS}
        statusError={null}
        isRefreshing={false}
        isCommitting={false}
        onRefresh={vi.fn()}
        onCommit={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByText('src/both.ts').nextElementSibling).toHaveTextContent(/^\+3 -1$/)
    expect(screen.getByText('src/added.ts').nextElementSibling).toHaveTextContent(/^\+2 -0$/)
    expect(screen.getByText('src/gone.ts').nextElementSibling).toHaveTextContent(/^\+0 -2$/)
    expect(screen.getByText(/files selected/)).toHaveTextContent('3/3 files selected • +5 -3')
  })

  // One rule everywhere: show both sides in the total whenever any line changed.
  it('shows both sides in the total when only one side has lines', () => {
    render(
      <CommitDialog
        projectPath="/repo"
        status={{
          ...STATUS,
          additions: 2,
          deletions: 0,
          filesChanged: 1,
          changedFiles: [changed('src/added.ts', 2, 0)],
        }}
        statusError={null}
        isRefreshing={false}
        isCommitting={false}
        onRefresh={vi.fn()}
        onCommit={vi.fn()}
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByText(/files selected/)).toHaveTextContent(/^1\/1 files selected • \+2 -0$/)
  })
})
