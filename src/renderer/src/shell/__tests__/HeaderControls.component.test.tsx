import type { GitStatusSummary } from '@shared/types/git'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { registerRightPanelController } from '@/shared/lib/right-panel-surfaces'
import {
  HeaderGitCapsule,
  HeaderLeft,
  SessionSummaryButton,
  TerminalButton,
} from '../HeaderControls'

function gitStatus(overrides?: Partial<GitStatusSummary>) {
  return {
    branch: 'main',
    additions: 12,
    deletions: 3,
    filesChanged: 2,
    changedFiles: [],
    clean: false,
    ahead: 0,
    behind: 0,
    ...overrides,
  } satisfies GitStatusSummary
}

describe('HeaderControls', () => {
  it('renders the collapsed-sidebar header affordance, project label, and inline Pop out', () => {
    const onToggleSidebar = vi.fn()

    render(
      <HeaderLeft
        projectPath="/Users/demo/OpenWaggle"
        sessionId={null}
        sidebarOpen={false}
        title="Working session"
        onToggleSidebar={onToggleSidebar}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Show sidebar' }))

    expect(screen.getByText('Working session')).toBeInTheDocument()
    expect(screen.getByText('OpenWaggle')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pop out' })).toBeDisabled()
    expect(onToggleSidebar).toHaveBeenCalledOnce()
  })

  // Failed against the project label's className in HeaderControls.tsx HeaderLeft: at 760 the title
  // shrank to nothing and left "· project" (jsdom has no container queries, so this reads the rule).
  it('gives a narrow header to the title, dropping the project with its dot', () => {
    render(
      <HeaderLeft
        projectPath="/Users/demo/OpenWaggle"
        sessionId={null}
        sidebarOpen
        title="Hello"
        onToggleSidebar={vi.fn()}
      />,
    )

    const project = document.querySelector('[data-qa="header-session-project"]')
    expect(project).toHaveTextContent('·OpenWaggle')
    expect(project).toHaveClass('@max-[640px]/header:hidden')
    expect(screen.getByText('Hello')).not.toHaveClass('@max-[640px]/header:hidden')
  })

  it('renders Hive identity on a quiet second line below the session title', () => {
    render(
      <HeaderLeft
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

  it('disables terminal without a project and hides the Git capsule when status is null', () => {
    render(
      <>
        <TerminalButton open={false} projectPath={null} onToggle={vi.fn()} />
        <HeaderGitCapsule
          diffOpen={false}
          isChatRoute
          isCommitting={false}
          status={null}
          onToggleDiff={vi.fn()}
          onOpenCommit={vi.fn()}
        />
      </>,
    )

    expect(screen.getByRole('button', { name: 'Open terminal' })).toBeDisabled()
    expect(document.querySelector('[data-qa="header-git-capsule"]')).toBeNull()
  })

  it('delegates enabled terminal, session-summary, diff and commit actions', () => {
    const onToggleTerminal = vi.fn()
    const onToggleSummary = vi.fn()
    const onToggleDiff = vi.fn()
    const onOpenCommit = vi.fn()

    render(
      <>
        <TerminalButton open projectPath="/repo" onToggle={onToggleTerminal} />
        <SessionSummaryButton
          open
          panelId="session-summary-session-1"
          suppressed={false}
          onToggle={onToggleSummary}
        />
        <HeaderGitCapsule
          diffOpen={false}
          isChatRoute
          isCommitting={false}
          status={gitStatus()}
          onToggleDiff={onToggleDiff}
          onOpenCommit={onOpenCommit}
        />
      </>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Hide terminal' }))
    const summaryButton = screen.getByRole('button', { name: 'Hide Session Summary' })
    fireEvent.click(summaryButton)
    const diffToggle = screen.getByRole('button', { name: 'Changes' })
    fireEvent.click(diffToggle)
    const commitButton = screen.getByRole('button', { name: 'Open commit dialog' })
    fireEvent.click(commitButton)

    expect(screen.getByText('main')).toBeInTheDocument()
    expect(screen.getByText('+12')).toBeInTheDocument()
    expect(screen.getByText('-3')).toBeInTheDocument()
    expect(onToggleTerminal).toHaveBeenCalledOnce()
    expect(summaryButton).toHaveAttribute('aria-pressed', 'true')
    expect(summaryButton).toHaveAttribute('aria-controls', 'session-summary-session-1')
    expect(summaryButton.querySelector('.lucide-layout-list')).toBeInTheDocument()
    expect(onToggleSummary).toHaveBeenCalledOnce()
    expect(onToggleDiff).toHaveBeenCalledOnce()
    expect(onOpenCommit).toHaveBeenCalledOnce()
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

  it('retains accessible actions and diff totals when compact labels collapse', () => {
    const onCommit = vi.fn()
    render(
      <HeaderGitCapsule
        diffOpen={false}
        isChatRoute
        isCommitting={false}
        status={gitStatus()}
        onToggleDiff={vi.fn()}
        onOpenCommit={onCommit}
      />,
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

  it('shows only the informational branch when the tree is clean', () => {
    render(
      <HeaderGitCapsule
        diffOpen={false}
        isChatRoute
        isCommitting={false}
        status={gitStatus({
          branch: 'feat/clean',
          additions: 0,
          deletions: 0,
          filesChanged: 0,
          clean: true,
        })}
        onToggleDiff={vi.fn()}
        onOpenCommit={vi.fn()}
      />,
    )

    expect(screen.getByText('feat/clean')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Changes' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open commit dialog' })).toBeNull()
  })
})
