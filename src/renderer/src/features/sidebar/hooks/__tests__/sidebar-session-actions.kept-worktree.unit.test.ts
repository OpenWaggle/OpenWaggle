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
    isOnSidebarPage: () => false,
  }
}

function actionsDeleting(
  id: SessionId,
  result: Awaited<ReturnType<Parameters<typeof createSidebarSessionActions>[0]['deleteSession']>>,
  toasts: { readonly showToast: () => void; readonly showPersistentToast: () => void },
) {
  return createSidebarSessionActions({
    activeSessionId: null,
    removalNavigation: navigation(id),
    matchingActiveSessionTree: null,
    matchingActiveWorkspace: null,
    navigate: vi.fn(),
    projectPath: '/project',
    queryClient: new QueryClient(),
    selectedModel: SupportedModelId('openai/gpt-5'),
    ...toasts,
    clearTransientDraftContext: vi.fn(),
    deleteSession: async () => result,
    loadChatSessions: async () => {},
    loadSessionTrees: async () => {},
    refreshSessionWorkspace: async () => {},
    togglePin: vi.fn(),
  })
}

// #634: a worktree whose project folder is gone is kept, and the row Delete says where, as it
// says where a Chat folder the Trash refused stayed.
it('says where the worktree is that a deletion kept because its project folder is gone', async () => {
  const id = SessionId('worktree-session')
  const worktree = '/Users/me/.openwaggle/worktrees/project/workspace-1'
  const showPersistentToast = vi.fn()
  const actions = actionsDeleting(
    id,
    { keptChatFolders: [], keptWorktrees: [{ sessionId: id, path: worktree }] },
    { showToast: vi.fn(), showPersistentToast },
  )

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

// Review of #643: the shell shows one toast at a time, so a second notice hid the first's path.
it('names a kept Chat folder, a kept worktree and kept saved notes in one toast', async () => {
  const id = SessionId('chat-with-worktree')
  const chatFolder = '/Users/me/OpenWaggle/Chats/chat-1'
  const worktree = '/Users/me/.openwaggle/worktrees/project/workspace-1'
  const showToast = vi.fn()
  const showPersistentToast = vi.fn()
  const actions = actionsDeleting(
    id,
    {
      keptChatFolders: [{ sessionId: id, path: chatFolder }],
      keptWorktrees: [{ sessionId: id, path: worktree }],
      savedNotes: { deleted: 0, failure: 'disk full' },
    },
    { showToast, showPersistentToast },
  )

  actions.delete(id)

  await vi.waitFor(() => expect(showPersistentToast).toHaveBeenCalledOnce())
  const [{ message }] = showPersistentToast.mock.calls[0] ?? [{ message: '' }]
  expect(message).toContain(chatFolder)
  expect(message).toContain(worktree)
  expect(message).toContain('disk full')
  expect(showToast).not.toHaveBeenCalled()
})
