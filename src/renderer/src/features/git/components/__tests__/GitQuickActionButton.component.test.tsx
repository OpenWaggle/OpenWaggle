import type { VcsStatus } from '@shared/types/git'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GitQuickActionButton } from '../GitQuickActionButton'

function status(overrides: Partial<VcsStatus> = {}) {
  const result: VcsStatus = {
    isRepo: true,
    sourceControlProvider: { id: 'github', host: 'github.com' },
    sourceControlHost: null,
    sourceControlAttention: null,
    sourceControlRepositoryUrl: null,
    hasPrimaryRemote: true,
    isDefaultRef: false,
    pushTargetRef: 'feature/x',
    pushTargetIsDefaultRef: false,
    refName: 'feature/x',
    hasWorkingTreeChanges: true,
    workingTree: { files: [], insertions: 0, deletions: 0 },
    hasUpstream: true,
    aheadCount: 0,
    behindCount: 0,
    aheadOfDefaultCount: 0,
    changeRequest: null,
    changeRequestAttention: null,
    changeRequestAccount: null,
    ...overrides,
  }
  return result
}

function callbacks() {
  return {
    onRunAction: vi.fn(),
    onPull: vi.fn(),
    onOpenChangeRequest: vi.fn(),
    onPublish: vi.fn(),
  }
}

describe('GitQuickActionButton', () => {
  it('renders the resolved label and dispatches the stacked action', () => {
    const cb = callbacks()
    render(<GitQuickActionButton status={status()} isBusy={false} {...cb} />)
    const button = screen.getByRole('button', { name: /Commit, push & PR/ })
    fireEvent.click(button)
    expect(cb.onRunAction).toHaveBeenCalledWith('commit_push_pr')
  })

  it('dispatches pull when behind upstream', () => {
    const cb = callbacks()
    render(
      <GitQuickActionButton
        status={status({ hasWorkingTreeChanges: false, behindCount: 2 })}
        isBusy={false}
        {...cb}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Pull' }))
    expect(cb.onPull).toHaveBeenCalled()
  })

  it('opens the change request when a PR is open and the ref is clean', () => {
    const cb = callbacks()
    render(
      <GitQuickActionButton
        status={status({
          hasWorkingTreeChanges: false,
          changeRequest: {
            title: 'T',
            url: 'https://x/1',
            baseRef: 'main',
            headRef: 'feature/x',
            state: 'open',
          },
        })}
        isBusy={false}
        {...cb}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /View PR/ }))
    expect(cb.onOpenChangeRequest).toHaveBeenCalled()
  })

  it('is disabled while busy', () => {
    const cb = callbacks()
    render(<GitQuickActionButton status={status()} isBusy={true} {...cb} />)
    const button = screen.getByRole('button')
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(cb.onRunAction).not.toHaveBeenCalled()
  })

  it('hides Publish repository when no connected host supports repository creation', () => {
    const cb = callbacks()
    const { container } = render(
      <GitQuickActionButton
        status={status({
          hasPrimaryRemote: false,
          hasUpstream: false,
          hasWorkingTreeChanges: false,
        })}
        isBusy={false}
        publishAvailable={false}
        {...cb}
      />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
