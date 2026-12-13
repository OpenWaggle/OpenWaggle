import type { GitBranchInfo } from '@shared/types/git'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import {
  SessionBranchRow,
  WorkspaceActions,
  WorkspaceKindRow,
} from '../SessionSummaryWorkspaceRows'

const { openPath, copyToClipboard } = vi.hoisted(() => ({
  openPath: vi.fn(),
  copyToClipboard: vi.fn(),
}))
// The main window's permission policy denies the browser clipboard, so Electron rejects every
// navigator.clipboard write; the stub fails the same way to catch a copy that bypasses the bridge.
const deniedWriteText = vi.fn()

vi.mock('@/shared/lib/ipc', () => ({ api: { openPath, copyToClipboard } }))

function branch(name: string, overrides: Partial<GitBranchInfo> = {}) {
  return {
    name,
    localName: name,
    fullName: `refs/heads/${name}`,
    isCurrent: name === 'main',
    isRemote: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    ...overrides,
  } satisfies GitBranchInfo
}

describe('Session Summary workspace rows', () => {
  beforeEach(() => {
    useUIStore.setState({ toastMessage: null, toastData: null })
    openPath.mockReset().mockResolvedValue(undefined)
    copyToClipboard.mockReset()
    deniedWriteText
      .mockReset()
      .mockRejectedValue(
        new DOMException(
          "Failed to execute 'writeText' on 'Clipboard': Write permission denied.",
          'NotAllowedError',
        ),
      )
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: deniedWriteText },
    })
  })

  it('explains the bound workspace and opens the exact working folder', () => {
    const canonicalPath =
      '/Users/diego/.codex/worktrees/01a03a0c-20e2-77f3-b7c6-37dce925aead/OpenWaggle'
    render(
      <>
        <WorkspaceKindRow workspaceKind="worktree" workingPath={canonicalPath} />
        <WorkspaceActions workingPath={canonicalPath} onToggleTerminal={vi.fn()} />
      </>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Workspace kind: Worktree' }))

    expect(
      within(screen.getByRole('dialog', { name: 'Workspace details' })).getByText('Workspace kind'),
    ).toBeInTheDocument()
    expect(screen.getByText(/workspace kind is fixed after the first message/i)).toBeInTheDocument()
    expect(screen.getByText('OpenWaggle')).toBeInTheDocument()
    expect(screen.queryByText(canonicalPath)).toBeNull()
    expect(document.body.textContent).not.toContain('.codex/worktrees')
    fireEvent.click(screen.getByRole('button', { name: 'Workspace kind: Worktree' }))
    fireEvent.click(screen.getByRole('button', { name: 'Workspace actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open working folder' }))
    expect(openPath).toHaveBeenCalledWith(canonicalPath)
  })

  it('refreshes, searches, and checks out a branch through the guarded callback', async () => {
    const onRefresh = vi.fn()
    const onSelect = vi.fn().mockResolvedValue(true)
    render(
      <SessionBranchRow
        branch="main"
        branches={[branch('main'), branch('feature/resources')]}
        busy={false}
        error={null}
        onRefresh={onRefresh}
        onSelect={onSelect}
        onCreate={vi.fn().mockResolvedValue(true)}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Branch: main' }))
    expect(onRefresh).toHaveBeenCalledOnce()
    fireEvent.change(screen.getByRole('textbox', { name: 'Search branches' }), {
      target: { value: 'resources' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'feature/resources' }))

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith('feature/resources'))
    expect(screen.queryByRole('dialog', { name: 'Choose a session branch' })).toBeNull()
  })

  it('offers an unmatched search as a new branch', async () => {
    const onCreate = vi.fn().mockResolvedValue(true)
    render(
      <SessionBranchRow
        branch="main"
        branches={[branch('main')]}
        busy={false}
        error={null}
        onRefresh={vi.fn()}
        onSelect={vi.fn().mockResolvedValue(true)}
        onCreate={onCreate}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Branch: main' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Search branches' }), {
      target: { value: 'feature/new-hub' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create feature/new-hub' }))

    await waitFor(() => expect(onCreate).toHaveBeenCalledWith('feature/new-hub'))
  })

  it('reports a working-folder failure', async () => {
    openPath.mockRejectedValueOnce(new Error('The working folder is unavailable.'))
    render(<WorkspaceActions workingPath="/project" onToggleTerminal={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: 'Workspace actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open working folder' }))
    await waitFor(() =>
      expect(useUIStore.getState().toastData).toEqual({
        message: 'The working folder is unavailable.',
        variant: 'error',
      }),
    )
  })

  it('copies the branch name and working path through the desktop clipboard bridge', async () => {
    render(
      <>
        <WorkspaceActions workingPath="/project" onToggleTerminal={vi.fn()} />
        <SessionBranchRow
          branch="ow/session-9ebb4e08"
          branches={[branch('ow/session-9ebb4e08')]}
          busy={false}
          error={null}
          onRefresh={vi.fn()}
          onSelect={vi.fn().mockResolvedValue(true)}
          onCreate={vi.fn().mockResolvedValue(true)}
        />
      </>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Branch: ow/session-9ebb4e08' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy branch name' }))
    fireEvent.click(screen.getByRole('button', { name: 'Workspace actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy working path' }))

    expect(copyToClipboard.mock.calls).toEqual([['ow/session-9ebb4e08'], ['/project']])
    expect(screen.queryByRole('dialog', { name: 'Choose a session branch' })).toBeNull()
    await waitFor(() => expect(deniedWriteText).not.toHaveBeenCalled())
    expect(useUIStore.getState().toastData).toBeNull()
  })
})
