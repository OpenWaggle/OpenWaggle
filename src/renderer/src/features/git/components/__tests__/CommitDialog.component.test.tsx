import type { GitStatusSummary } from '@shared/types/git'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CommitDialog } from '../CommitDialog'

vi.mock('@/shared/hooks/useEscapeHotkey', () => ({
  useEscapeHotkey: vi.fn(),
}))

function status() {
  const summary: GitStatusSummary = {
    branch: 'main',
    additions: 5,
    deletions: 2,
    filesChanged: 2,
    changedFiles: [
      {
        path: 'src/app.ts',
        status: 'modified',
        staged: false,
        unstaged: true,
        additions: 3,
        deletions: 1,
      },
      {
        path: 'src/new.ts',
        status: 'added',
        staged: false,
        unstaged: true,
        additions: 2,
        deletions: 1,
      },
    ],
    clean: false,
    ahead: 0,
    behind: 0,
  }
  return summary
}

describe('CommitDialog', () => {
  it('commits the selected files with a trimmed message and closes on success', async () => {
    const onCommit = vi
      .fn()
      .mockResolvedValue({ ok: true, commitHash: 'abc123', summary: 'abc123' })
    const onClose = vi.fn()

    render(
      <CommitDialog
        projectPath="/repo"
        status={status()}
        statusError={null}
        isRefreshing={false}
        isCommitting={false}
        onRefresh={vi.fn()}
        onCommit={onCommit}
        onClose={onClose}
      />,
    )

    fireEvent.change(screen.getByPlaceholderText('Describe your changes'), {
      target: { value: '  Refactor shell  ' },
    })
    fireEvent.click(screen.getByLabelText('Amend last commit'))
    fireEvent.click(screen.getByText('src/new.ts'))
    fireEvent.click(screen.getByRole('button', { name: 'Commit' }))

    await waitFor(() =>
      expect(onCommit).toHaveBeenCalledWith('Refactor shell', true, ['src/app.ts']),
    )
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('shows human commit failures without closing the dialog', async () => {
    const onCommit = vi.fn().mockResolvedValue({
      ok: false,
      code: 'nothing-to-commit',
      message: 'nothing changed',
    })
    const onClose = vi.fn()

    render(
      <CommitDialog
        projectPath="/repo"
        status={status()}
        statusError={null}
        isRefreshing={false}
        isCommitting={false}
        onRefresh={vi.fn()}
        onCommit={onCommit}
        onClose={onClose}
      />,
    )

    fireEvent.change(screen.getByPlaceholderText('Describe your changes'), {
      target: { value: 'No-op' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Commit' }))

    expect(await screen.findByText('No changes are available to commit.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  // What the Session Host answers when another OpenWaggle process keeps the repository's lock.
  it('shows the sentence of a commit another OpenWaggle process kept waiting, whole', async () => {
    const sentence =
      'Another OpenWaggle process (number 4242) is changing the Git repository at /repo/.git and did not finish within 15 minutes. Try again when it has finished. If no other OpenWaggle is running, delete /repo/.git/openwaggle-mutation.lock and try again.'
    const onCommit = vi.fn().mockResolvedValue({ ok: false, code: 'unknown', message: sentence })
    const onClose = vi.fn()

    render(
      <CommitDialog
        projectPath="/repo"
        status={status()}
        statusError={null}
        isRefreshing={false}
        isCommitting={false}
        onRefresh={vi.fn()}
        onCommit={onCommit}
        onClose={onClose}
      />,
    )

    fireEvent.change(screen.getByPlaceholderText('Describe your changes'), {
      target: { value: 'Change the seed' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Commit' }))

    expect(await screen.findByText(sentence)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})
