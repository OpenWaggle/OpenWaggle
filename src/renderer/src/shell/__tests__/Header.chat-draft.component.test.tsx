import { screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { Header } from '../Header'
import { resetWorkspaceShellStores } from './workspace-shell.test-harness'
import { renderAtRoute } from './workspace-shell-render.test-harness'

/*
 * A draft's header while the saved open project still names the project the person left: the
 * chat route clears it for a Chat in the background (ADR 0076). The draft decides whether it is a
 * Chat; a project draft stays on the saved project. Only the preload is replaced.
 */
const PREVIOUS = '/repo/previous'

const mocks = vi.hoisted(() => ({
  getGitStatus: vi.fn(async () => null),
  listGitBranches: vi.fn(async () => []),
}))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

function openDraft(projectPath: string | null) {
  useChatStore.setState({
    activeSessionId: null,
    activeSession: null,
    draftSession: { projectPath },
  })
  return renderAtRoute(<Header />)
}

describe('The header of a draft while the saved project is still the previous one', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetWorkspaceShellStores(PREVIOUS)
  })
  afterEach(() => resetWorkspaceShellStores(null))

  it('names a New chat draft New chat, with no project, Commit button or terminal yet', async () => {
    await openDraft(null)

    expect(screen.getByText('New chat')).toBeInTheDocument()
    expect(screen.queryByText('previous')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open commit dialog' })).toBeNull()
    const terminal = screen.getByRole('button', { name: 'Open terminal' })
    expect(terminal).toBeDisabled()
    expect(terminal).toHaveAttribute('title', 'Available after the first message')
  })

  it('names a project draft New session, in the saved project, with no Commit until dirty', async () => {
    await openDraft(PREVIOUS)

    expect(screen.getByText('New session')).toBeInTheDocument()
    expect(screen.getByText('previous')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open commit dialog' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Changes' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Open terminal' })).toBeEnabled()
  })
})
