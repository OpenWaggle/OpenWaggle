import { SessionId, SupportedModelId } from '@shared/types/brand'
import { QueryClient } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, expect, it, vi } from 'vitest'
import { useChatStore } from '@/features/chat/state'
import { ToastOverlay } from '@/shell/ToastOverlay'
import { useUIStore } from '@/shell/ui-store'
import { createSidebarSessionActions } from '@/features/sidebar/hooks/sidebar-session-actions'

vi.mock('@/shared/lib/ipc', () => ({ api: { revealPath: vi.fn(async () => undefined) } }))
vi.mock('@/shell/workspace-panel-cleanup', () => ({
  archiveWorkspaceOwner: vi.fn(async () => undefined),
  deleteWorkspaceOwner: vi.fn(async () => undefined),
}))

const SESSION = SessionId('worktree-session')
const KEPT = '/Users/me/.openwaggle/worktrees/project/workspace-1'

beforeEach(() => {
  useUIStore.getState().clearToast()
  useChatStore.setState({
    activeSessionId: SESSION,
    activeSession: fromPartial({
      id: SESSION,
      projectPath: '/Users/me/project',
      worktreePath: KEPT,
    }),
  })
})

type Deps = Parameters<typeof createSidebarSessionActions>[0]

function sidebarActions(deleted: Awaited<ReturnType<Deps['deleteSession']>>) {
  return createSidebarSessionActions(
    fromPartial({
      activeSessionId: SESSION,
      removalNavigation: {
        getActiveSessionId: () => SESSION,
        hasDraftSession: () => false,
        getVisibleSessionIds: () => [SESSION],
        isSessionListed: () => true,
        selectSession: vi.fn(),
        clearActiveSession: vi.fn(),
        isOnSidebarPage: () => false,
      },
      matchingActiveSessionTree: null,
      matchingActiveWorkspace: null,
      navigate: vi.fn(),
      projectPath: '/Users/me/project',
      queryClient: new QueryClient(),
      selectedModel: SupportedModelId('openai/gpt-5'),
      showToast: useUIStore.getState().showToast,
      showPersistentToast: useUIStore.getState().showPersistentToast,
      clearTransientDraftContext: vi.fn(),
      deleteSession: async () => deleted,
      loadChatSessions: async () => {},
      loadSessionTrees: async () => {},
      refreshSessionWorkspace: async () => {},
      togglePin: vi.fn(),
    }),
  )
}

/*
 * QA of #634: deleting the open worktree Session whose project folder is gone said "The worktree
 * at . was kept…": the toast showed paths relative to the open Session, whose worktree is the
 * kept folder. A kept folder is named in full.
 */
it('names the kept worktree in full when the deleted Session was the open one', async () => {
  render(<ToastOverlay />)
  const actions = sidebarActions({
    keptChatFolders: [],
    keptWorktrees: [{ sessionId: SESSION, path: KEPT }],
  })

  act(() => actions.delete(SESSION))

  await waitFor(() =>
    expect(
      screen.getByText(
        `The worktree at ${KEPT} was kept because its project folder no longer exists. Delete it yourself once you have checked it.`,
      ),
    ).toBeInTheDocument(),
  )
})

// A Chat folder the Trash refused is the open Chat's own folder, named in full too.
it('names a kept Chat folder in full when the deleted Chat was the open one', async () => {
  const folder = '/Users/me/.openwaggle/chats/2026-12-04-plan-the-trip-1a2b3c4d'
  useChatStore.setState({
    activeSession: fromPartial({ id: SESSION, projectPath: folder, worktreePath: null }),
  })
  render(<ToastOverlay />)

  act(() =>
    sidebarActions({ keptChatFolders: [{ sessionId: SESSION, path: folder }] }).delete(SESSION),
  )

  await waitFor(() =>
    expect(
      screen.getByText(
        `Deleted, but the chat folder could not be moved to the Trash. It is still at ${folder}.`,
      ),
    ).toBeInTheDocument(),
  )
})
