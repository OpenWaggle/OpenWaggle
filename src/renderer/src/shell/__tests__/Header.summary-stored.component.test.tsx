import { SessionId } from '@shared/types/brand'
import { screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { useSessionSummaryUIStore } from '@/features/session-summary'
import { Header } from '../Header'
import { resetWorkspaceShellStores } from './workspace-shell.test-harness'
import { renderAtRoute } from './workspace-shell-render.test-harness'

/*
 * The main window's Session Summary toggle when a Session comes back from its pop-out. The toggle
 * read the store alone, so it showed the Summary open for a frame though the person had closed it
 * in the pop-out. Only the preload is replaced.
 */
const STORED_PANEL = 'openwaggle:session-summary:chat-1:panel'

const mocks = vi.hoisted(() => ({ listGitBranches: vi.fn(async () => []) }))
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

describe('The Session Summary toggle of a Session back from its pop-out', () => {
  beforeEach(() => {
    resetWorkspaceShellStores(null)
    useChatStore.setState({
      activeSessionId: SessionId('chat-1'),
      activeSession: {
        id: SessionId('chat-1'),
        title: 'Split the rent',
        messages: [],
        projectPath: null,
        createdAt: 1,
        updatedAt: 2,
      },
    })
    useSessionSummaryUIStore.getState().syncPanel('chat-1', {
      available: true,
      autoHidden: false,
      rightSidebarOpen: false,
    })
  })
  afterEach(() => {
    localStorage.removeItem(STORED_PANEL)
    useSessionSummaryUIStore.setState({ panels: {}, toggleFocusTargetSessionId: null })
    resetWorkspaceShellStores(null)
  })

  it('shows the Summary closed as soon as the other window stored it closed', async () => {
    localStorage.setItem(STORED_PANEL, 'false')
    await renderAtRoute(<Header />)

    expect(screen.getByRole('button', { name: 'Open Session Summary' })).toBeInTheDocument()
  })

  it('shows it open while nothing says otherwise', async () => {
    await renderAtRoute(<Header />)

    expect(screen.getByRole('button', { name: 'Hide Session Summary' })).toBeInTheDocument()
  })
})
