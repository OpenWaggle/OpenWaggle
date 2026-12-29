import type { GitBranchInfo } from '@shared/types/git'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BranchPickerList } from '../BranchPickerList'

const BRANCHES: readonly GitBranchInfo[] = [
  {
    name: 'main',
    localName: 'main',
    fullName: 'refs/heads/main',
    isRemote: false,
    isCurrent: true,
    isDefault: true,
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
  },
  {
    name: 'feat/active',
    localName: 'feat/active',
    fullName: 'refs/heads/feat/active',
    isRemote: false,
    isCurrent: true,
    isDefault: false,
    upstream: null,
    ahead: 0,
    behind: 0,
  },
  {
    name: 'feat/worktree-branch',
    localName: 'feat/worktree-branch',
    fullName: 'refs/heads/feat/worktree-branch',
    isRemote: false,
    isCurrent: false,
    isDefault: false,
    worktreePath: '/wt/repo/feat-worktree',
    upstream: null,
    ahead: 0,
    behind: 0,
  },
  {
    name: 'origin/release',
    localName: 'release',
    fullName: 'refs/remotes/origin/release',
    isRemote: true,
    isCurrent: false,
    isDefault: false,
    upstream: null,
    ahead: 0,
    behind: 0,
  },
]

describe('BranchPickerList', () => {
  it('renders default, current, worktree, and remote badges in priority order', () => {
    render(
      <BranchPickerList
        filteredBranches={BRANCHES}
        localBranches={BRANCHES.filter((branch) => !branch.isRemote)}
        remoteBranches={BRANCHES.filter((branch) => branch.isRemote)}
        selectedRef="main"
        onSelectRef={vi.fn()}
      />,
    )

    const mainRow = screen.getByRole('option', { name: /^main/ })
    const activeRow = screen.getByRole('option', { name: /^feat\/active/ })
    const worktreeRow = screen.getByRole('option', { name: /^feat\/worktree-branch/ })
    const remoteRow = screen.getByRole('option', { name: /^origin\/release/ })
    expect(mainRow).toHaveTextContent('default')
    expect(mainRow).not.toHaveTextContent('current')
    expect(activeRow).toHaveTextContent('current')
    expect(worktreeRow).toHaveTextContent('worktree')
    expect(remoteRow).toHaveTextContent('remote')
  })
})
