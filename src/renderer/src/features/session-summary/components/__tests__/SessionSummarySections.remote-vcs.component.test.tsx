import type { VcsStatus } from '@shared/types/git'
import { fireEvent, render, screen } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import type { ChangeRequestOpener } from '../ChangeRequestLinkRow'
import { WorkspaceSummarySection } from '../SessionSummarySections'

vi.mock('@/shared/lib/ipc', () => ({ api: { configureSourceControl: vi.fn() } }))

function opener(destination: ChangeRequestOpener['destination'] = 'inspector') {
  return {
    destination,
    openInInspector: vi.fn<(url: string) => void>(),
    openOnWebsite: vi.fn<(url: string) => void>(),
  } satisfies ChangeRequestOpener
}

const GITHUB_STATUS = fromPartial<VcsStatus>({
  isRepo: true,
  sourceControlProvider: { id: 'github', host: 'github.com' },
  sourceControlAttention: null,
  sourceControlRepositoryUrl: 'https://github.com/o/r',
  changeRequestAttention: null,
  changeRequest: null,
})

function input(
  remoteVcsState: 'loading' | 'loaded' | 'error' | 'unavailable',
  onCreateChangeRequest = vi.fn(),
  onRefreshVcsStatus = vi.fn(),
  changeRequestOpener: ChangeRequestOpener = opener(),
) {
  return {
    expanded: true,
    workspaceKind: 'local' as const,
    workingPath: null,
    gitStatus: null,
    vcsStatus: GITHUB_STATUS,
    remoteVcsState,
    localVcsState: 'loaded' as const,
    localVcsProblem: null,
    branches: [],
    branchBusy: false,
    branchError: null,
    onExpandedChange: vi.fn(),
    onOpenDiff: vi.fn(),
    onCreateChangeRequest,
    changeRequestOpener,
    sourceControlTerminal: null,
    onToggleTerminal: vi.fn(),
    onRefreshBranches: vi.fn(),
    onRefreshVcsStatus,
    onRecheckSourceControl: vi.fn(async () => undefined),
    onSelectBranch: vi.fn().mockResolvedValue(true),
    onCreateBranch: vi.fn().mockResolvedValue(true),
    quickAction: {
      kind: 'show_hint' as const,
      label: 'Commit or push',
      disabled: true,
      hint: 'Unavailable',
    },
    onQuickAction: vi.fn(),
  }
}

describe('Session Summary branch row of a deleted Session folder', () => {
  // QA round 5 (P6-14): the row said "Loading branch…" for a worktree folder that was gone.
  it('shows the sentence the Host gave instead of a branch', () => {
    render(
      <WorkspaceSummarySection
        input={{
          ...input('unavailable'),
          vcsStatus: null,
          localVcsState: 'unavailable',
          localVcsProblem: "This Session's worktree folder no longer exists.",
        }}
      />,
    )

    expect(screen.getByText("This Session's worktree folder no longer exists.")).toBeVisible()
    expect(screen.queryByText('Loading branch…')).toBeNull()
  })
})

describe('Session Summary remote change-request state', () => {
  it.each(['loading', 'error'] as const)(
    'does not claim a detached HEAD while local Git status is %s',
    (localVcsState) => {
      render(
        <WorkspaceSummarySection
          input={{ ...input('unavailable'), vcsStatus: null, localVcsState }}
        />,
      )

      expect(screen.queryByRole('button', { name: 'Branch: Detached HEAD' })).toBeNull()
      expect(
        screen.getByText(localVcsState === 'loading' ? 'Loading branch…' : 'Branch unavailable'),
      ).toBeInTheDocument()
    },
  )

  it('omits inert Git rows when the opened workspace is not a repository', () => {
    render(
      <WorkspaceSummarySection
        input={{ ...input('unavailable'), vcsStatus: null, workingPath: '/tmp/project' }}
      />,
    )

    expect(screen.getByRole('button', { name: 'Workspace kind: Local' })).toBeInTheDocument()
    expect(screen.queryByText('Changes')).toBeNull()
    expect(screen.queryByRole('button', { name: /Branch:/ })).toBeNull()
    expect(screen.queryByText('Commit or push')).toBeNull()
    expect(screen.queryByText(/PR status/)).toBeNull()
  })

  it('never offers creation before existing-request discovery settles', () => {
    const onCreate = vi.fn()
    const { rerender } = render(<WorkspaceSummarySection input={input('loading', onCreate)} />)

    const checking = screen.getByRole('button', { name: 'Checking PR status…' })
    expect(checking).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(checking)
    expect(onCreate).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull()

    rerender(<WorkspaceSummarySection input={input('loaded', onCreate)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Create PR' }))
    expect(onCreate).toHaveBeenCalledOnce()
  })

  it('disables request creation on a detached HEAD with a recovery reason', () => {
    const onCreate = vi.fn()
    render(
      <WorkspaceSummarySection
        input={{
          ...input('loaded', onCreate),
          vcsStatus: fromPartial<VcsStatus>({ ...GITHUB_STATUS, refName: null }),
        }}
      />,
    )

    const create = screen.getByRole('button', { name: 'Create PR' })
    expect(create).toHaveAttribute('aria-disabled', 'true')
    expect(create).toHaveAttribute(
      'title',
      'Create or check out a branch before creating a pull request.',
    )
    fireEvent.click(create)
    expect(onCreate).not.toHaveBeenCalled()
  })

  // One rule: no counts when both sides are zero (submodule/binary), both sides when any line changed.
  it.each([
    [0, 0, 'Changes'],
    [4, 0, 'Changes+4 -0'],
  ])('writes the Changes of +%i -%i as %s', (additions, deletions, text) => {
    render(
      <WorkspaceSummarySection
        input={{
          ...input('loaded'),
          gitStatus: {
            branch: 'main',
            additions,
            deletions,
            filesChanged: 1,
            changedFiles: [],
            clean: false,
            ahead: 0,
            behind: 0,
          },
        }}
      />,
    )

    expect(screen.getByText('Changes').parentElement).toHaveTextContent(
      new RegExp(`^${text.replace('+', '\\+')}$`),
    )
  })

  it('waits for detailed dirty-file status before opening the composer', () => {
    const onCreate = vi.fn()
    render(
      <WorkspaceSummarySection
        input={{
          ...input('loaded', onCreate),
          gitStatus: null,
          vcsStatus: fromPartial<VcsStatus>({
            ...GITHUB_STATUS,
            refName: 'main',
            defaultRef: 'main',
            isDefaultRef: true,
            hasWorkingTreeChanges: true,
          }),
        }}
      />,
    )

    const create = screen.getByRole('button', { name: 'Create PR' })
    expect(create).toHaveAttribute('aria-disabled', 'true')
    expect(create).toHaveAttribute(
      'title',
      'Waiting for local change details before creating a pull request.',
    )
    fireEvent.click(create)
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('offers a status retry, not creation, after remote discovery fails', () => {
    const onRefresh = vi.fn()
    render(<WorkspaceSummarySection input={input('error', vi.fn(), onRefresh)} />)

    expect(screen.queryByRole('button', { name: 'Create PR' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry PR status' }))
    expect(onRefresh).toHaveBeenCalledOnce()
  })

  it('keeps a retry action visible after local status recovery is exhausted', () => {
    const onQuickAction = vi.fn()
    render(
      <WorkspaceSummarySection
        input={{
          ...input('error'),
          gitStatus: null,
          vcsStatus: null,
          localVcsState: 'error',
          quickAction: {
            kind: 'refresh_status',
            label: 'Retry Git status',
            disabled: false,
          },
          onQuickAction,
        }}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Retry Git status' }))
    expect(onQuickAction).toHaveBeenCalledOnce()
  })
})
