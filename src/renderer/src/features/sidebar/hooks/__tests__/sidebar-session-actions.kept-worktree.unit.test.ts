import { SessionId, SupportedModelId } from '@shared/types/brand'
import { QueryClient } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { createSidebarSessionActions } from '../sidebar-session-actions'

vi.mock('@/shared/lib/ipc', () => ({ api: { revealPath: vi.fn(async () => undefined) } }))
vi.mock('@/shell/workspace-panel-cleanup', () => ({
  archiveWorkspaceOwner: vi.fn(async () => undefined),
  deleteWorkspaceOwner: vi.fn(async () => undefined),
}))

function navigation(id: SessionId) {
  return {
    getActiveSessionId: vi.fn(() => null),
    hasDraftSession: () => false,
    getVisibleSessionIds: () => [id],
    isSessionListed: () => true,
    selectSession: vi.fn(),
    clearActiveSession: vi.fn(),
  }
}

// #634: a worktree whose project folder is gone is kept, and the row Delete says where, as it
// says where a Chat folder the Trash refused stayed.
it('says where the worktree is that a deletion kept because its project folder is gone', async () => {
  const id = SessionId('worktree-session')
  const worktree = '/Users/me/.openwaggle/worktrees/project/workspace-1'
  const showPersistentToast = vi.fn()
  const actions = createSidebarSessionActions({
    activeSessionId: null,
    removalNavigation: navigation(id),
    matchingActiveSessionTree: null,
    matchingActiveWorkspace: null,
    navigate: vi.fn(),
    projectPath: '/project',
    queryClient: new QueryClient(),
    selectedModel: SupportedModelId('openai/gpt-5'),
    showToast: vi.fn(),
    showPersistentToast,
    clearTransientDraftContext: vi.fn(),
    deleteSession: async () => ({
      keptChatFolders: [],
      keptWorktrees: [{ sessionId: id, path: worktree }],
    }),
    loadChatSessions: async () => {},
    loadSessionTrees: async () => {},
    refreshSessionWorkspace: async () => {},
    togglePin: vi.fn(),
  })

  actions.delete(id)

  await vi.waitFor(() =>
    expect(showPersistentToast).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `The worktree at ${worktree} was kept because its project folder no longer exists. Delete it yourself once you have checked it.`,
        persistent: true,
        action: expect.objectContaining({ label: 'Reveal in Finder' }),
      }),
    ),
  )
})
