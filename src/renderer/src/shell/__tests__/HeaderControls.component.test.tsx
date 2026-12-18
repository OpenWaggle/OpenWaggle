import type { GitStatusSummary } from '@shared/types/git'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { registerRightPanelController } from '@/shared/lib/right-panel-surfaces'
import {
  CommitButton,
  DiffToggleButton,
  HeaderLeft,
  SessionSummaryButton,
  TerminalButton,
} from '../HeaderControls'

function gitStatus() {
  return {
    branch: 'main',
    additions: 12,
    deletions: 3,
    filesChanged: 2,
    changedFiles: [],
    clean: false,
    ahead: 0,
    behind: 0,
  } satisfies GitStatusSummary
}

describe('HeaderControls', () => {
  it('renders the collapsed-sidebar header affordance and project label', () => {
    const onToggleSidebar = vi.fn()

    render(
      <HeaderLeft
        activeBranchName="feature/test"
        projectPath="/Users/demo/OpenWaggle"
        sessionId={null}
        sidebarOpen={false}
        title="Working session"
        onToggleSidebar={onToggleSidebar}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Show sidebar' }))

    expect(screen.getByText('Working session')).toBeInTheDocument()
    expect(screen.getByText('/ feature/test')).toBeInTheDocument()
    expect(screen.getByText('OpenWaggle')).toBeInTheDocument()
    expect(onToggleSidebar).toHaveBeenCalledOnce()
  })

  it('renders Hive identity on a quiet second line below the session title', () => {
    render(
      <HeaderLeft
        activeBranchName="main"
        projectPath="/Users/demo/OpenWaggle"
        sessionId={null}
        sidebarOpen
        title="Migration and recovery"
        sessionIdentity={{ role: 'worker', agentDefinitionName: 'security-reviewer' }}
        onToggleSidebar={vi.fn()}
      />,
    )

    const main = document.querySelector('[data-qa="header-session-main"]')
    const identity = document.querySelector('[data-qa="header-session-identity"]')

    expect(main).toHaveTextContent('Migration and recovery')
    expect(main?.contains(identity)).toBe(false)
    expect(identity).toHaveTextContent('Worker')
    expect(identity).toHaveTextContent('security-reviewer')
    expect(identity).not.toHaveClass('border')
  })

  it('says how many Workers below still run and lists only them in the Hive panel (ADR 0065, issue 639)', () => {
    const showSurface = vi.fn()
    const showRunningWorkers = vi.fn()
    const release = registerRightPanelController({
      toggleSurface: vi.fn(),
      showSurface,
      showRunningWorkers,
      togglePanel: vi.fn(),
      closePanel: vi.fn(),
    })
    const { rerender } = render(
      <HeaderLeft
        activeBranchName="main"
        projectPath="/Users/demo/OpenWaggle"
        sessionId={null}
        sidebarOpen
        title="Release prep"
        sessionIdentity={{ role: 'queen', runningWorkerCount: 3 }}
        onToggleSidebar={vi.fn()}
      />,
    )

    const identity = document.querySelector('[data-qa="header-session-identity"]')
    expect(identity).toHaveTextContent('Queen')
    expect(identity).toHaveTextContent('3 Workers running')
    expect(identity).not.toHaveTextContent('working')
    fireEvent.click(
      screen.getByRole('button', { name: '3 Workers running, show them in the Hive panel' }),
    )
    expect(showRunningWorkers).toHaveBeenCalledOnce()
    expect(showSurface).not.toHaveBeenCalled()
    release()

    rerender(
      <HeaderLeft
        activeBranchName="main"
        projectPath="/Users/demo/OpenWaggle"
        sessionId={null}
        sidebarOpen
        title="Release prep"
        sessionIdentity={{ role: 'worker', runningWorkerCount: 1 }}
        onToggleSidebar={vi.fn()}
      />,
    )
    expect(screen.getByText('1 Worker running')).toBeVisible()

    rerender(
      <HeaderLeft
        activeBranchName="main"
        projectPath="/Users/demo/OpenWaggle"
        sessionId={null}
        sidebarOpen
        title="Release prep"
        sessionIdentity={{ role: 'queen' }}
        onToggleSidebar={vi.fn()}
      />,
    )
    expect(document.querySelector('[data-qa="header-running-workers"]')).toBeNull()
  })

  it('shows an Agent definition without inventing Hive lineage for an independent Session', () => {
    render(
      <HeaderLeft
        activeBranchName="main"
        projectPath="/Users/demo/OpenWaggle"
        sessionId={null}
        sidebarOpen
        title="Independent review"
        sessionIdentity={{ agentDefinitionName: 'security-reviewer' }}
        onToggleSidebar={vi.fn()}
      />,
    )

    const identity = document.querySelector('[data-qa="header-session-identity"]')
    expect(identity).toHaveTextContent('security-reviewer')
    expect(identity).not.toHaveTextContent('Queen')
    expect(identity).not.toHaveTextContent('Worker')
  })

  it('disables terminal and commit buttons without a project', () => {
    render(
      <>
        <TerminalButton open={false} projectPath={null} onToggle={vi.fn()} />
        <CommitButton isCommitting={false} projectPath={null} onOpen={vi.fn()} />
      </>,
    )

    expect(screen.getByRole('button', { name: 'Open terminal' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Open commit dialog' })).toBeDisabled()
  })

  it('delegates enabled terminal, session-summary and diff actions', () => {
    const onToggleTerminal = vi.fn()
    const onToggleSummary = vi.fn()
    const onToggleDiff = vi.fn()

    render(
      <>
        <TerminalButton open projectPath="/repo" onToggle={onToggleTerminal} />
        <SessionSummaryButton
          open
          panelId="session-summary-session-1"
          suppressed={false}
          onToggle={onToggleSummary}
        />
        <DiffToggleButton
          error={null}
          isChatRoute
          isLoading={false}
          open={false}
          projectPath="/repo"
          status={gitStatus()}
          onToggle={onToggleDiff}
        />
      </>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Hide terminal' }))
    const summaryButton = screen.getByRole('button', { name: 'Hide Session Summary' })
    fireEvent.click(summaryButton)
    const diffToggle = screen.getByRole('button', { name: 'Changes' })
    expect(diffToggle).toHaveAttribute('data-git-status-state', 'ready')
    fireEvent.click(diffToggle)

    expect(screen.getByText('+12')).toBeInTheDocument()
    expect(screen.getByText('-3')).toBeInTheDocument()
    expect(onToggleTerminal).toHaveBeenCalledOnce()
    expect(summaryButton).toHaveAttribute('aria-pressed', 'true')
    expect(summaryButton).toHaveAttribute('aria-controls', 'session-summary-session-1')
    expect(summaryButton.querySelector('.lucide-layout-list')).toBeInTheDocument()
    expect(onToggleSummary).toHaveBeenCalledOnce()
    expect(onToggleDiff).toHaveBeenCalledOnce()
  })

  it('keeps the Summary control visible but disabled while another side panel owns the space', () => {
    render(
      <SessionSummaryButton
        open={false}
        panelId="session-summary-session-1"
        suppressed
        onToggle={vi.fn()}
      />,
    )

    const button = screen.getByRole('button', { name: 'Open Session Summary' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute(
      'title',
      'Session Summary is hidden while the side panel is open',
    )
  })

  it('shows non-status diff text for loading and error states', () => {
    const { rerender } = render(
      <DiffToggleButton
        error={null}
        isChatRoute
        isLoading
        open={false}
        projectPath="/repo"
        status={null}
        onToggle={vi.fn()}
      />,
    )

    expect(screen.getByText('Loading diff…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute(
      'data-git-status-state',
      'loading',
    )

    rerender(
      <DiffToggleButton
        error="not a git repo"
        isChatRoute
        isLoading={false}
        open={false}
        projectPath="/repo"
        status={null}
        onToggle={vi.fn()}
      />,
    )

    expect(screen.getByText('Git unavailable')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Changes' })).toHaveAttribute(
      'data-git-status-state',
      'error',
    )
  })

  it('retains accessible actions and diff totals when compact labels collapse', () => {
    const onCommit = vi.fn()
    render(
      <>
        <CommitButton isCommitting={false} projectPath="/repo" onOpen={onCommit} />
        <DiffToggleButton
          error={null}
          isChatRoute
          isLoading={false}
          open={false}
          projectPath="/repo"
          status={gitStatus()}
          onToggle={vi.fn()}
        />
      </>,
    )
    const commit = screen.getByRole('button', { name: 'Open commit dialog' })
    expect(commit.querySelector('.lucide-git-commit-horizontal')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    fireEvent.click(commit)
    expect(onCommit).toHaveBeenCalledOnce()
    const diff = screen.getByRole('button', { name: 'Changes' })
    expect(diff).toHaveAttribute('title', 'Changes: +12 -3')
    expect(diff.querySelector('.lucide-file-diff')).toHaveAttribute('aria-hidden', 'true')
  })
  /*
   * QA round 17: a worktree whose only change is inside a submodule read "+0 -0" in the top bar.
   * The top bar and Session Summary's Changes follow the one rule for counts: no counts when
   * both sides are zero, and a side without lines left out.
   */
  it.each([
    [0, 0, 'Changes', 'Changes'],
    [5, 0, '+5', 'Changes: +5'],
    [0, 2, '-2', 'Changes: -2'],
  ])('shows +%i -%i as %s', (additions, deletions, text, title) => {
    render(
      <DiffToggleButton
        error={null}
        isChatRoute
        isLoading={false}
        open={false}
        projectPath="/repo"
        status={{ ...gitStatus(), additions, deletions }}
        onToggle={vi.fn()}
      />,
    )

    const diff = screen.getByRole('button', { name: 'Changes' })
    expect(diff).toHaveTextContent(new RegExp(`^${text.replace('+', '\\+')}$`))
    expect(diff).toHaveAttribute('title', title)
  })
})
