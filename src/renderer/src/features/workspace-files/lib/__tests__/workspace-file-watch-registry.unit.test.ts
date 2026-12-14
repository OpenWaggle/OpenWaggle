import type { FolderMissingAnswer } from '@shared/types/folder-missing'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const listeners = new Set<(event: { workingPath: string }) => void>()
  return {
    listeners,
    watchWorkspaceFiles: vi.fn<(root: string) => Promise<string | FolderMissingAnswer>>(
      async (root) => root,
    ),
    unwatchWorkspaceFiles: vi.fn(async () => undefined),
    onWorkspaceFilesChanged: (listener: (event: { workingPath: string }) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
})
vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(mocks),
}))

const { retainWorkspaceFileWatch } = await import('../workspace-file-watch-registry')

const FOLDER = '/home/me/.openwaggle/chats/2026-12-04-split-the-rent-chat0001'

function changeIn(workingPath: string) {
  for (const listener of mocks.listeners) listener({ workingPath })
}

describe('watching a folder that several views show', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listeners.clear()
  })

  // The header's Files button and the Files panel watch one Chat folder; main keeps one watch per
  // window and folder, so the panel closing stopped the button hearing changes.
  it('keeps watching until the last view lets go, and asks main once', async () => {
    const header = vi.fn()
    const panel = vi.fn()
    const headerWatch = retainWorkspaceFileWatch(FOLDER, header)
    const panelWatch = retainWorkspaceFileWatch(FOLDER, panel)
    await Promise.all([headerWatch.ready, panelWatch.ready])

    panelWatch.release()
    changeIn(FOLDER)

    expect(mocks.watchWorkspaceFiles).toHaveBeenCalledOnce()
    expect(mocks.unwatchWorkspaceFiles).not.toHaveBeenCalled()
    expect(header).toHaveBeenCalledOnce()
    expect(panel).not.toHaveBeenCalled()

    headerWatch.release()
    expect(mocks.unwatchWorkspaceFiles).toHaveBeenCalledWith(FOLDER)
  })

  // QA round 21: the Files panel says the folder is gone; the watch adds no error toast to it.
  it('settles a watch of a folder that is gone without an error, and asks main again later', async () => {
    mocks.watchWorkspaceFiles.mockResolvedValueOnce({
      type: 'folder-missing',
      message: "This Session's worktree folder no longer exists.",
    })
    const first = retainWorkspaceFileWatch(FOLDER, vi.fn())
    await expect(first.ready).resolves.toBe(FOLDER)
    first.release()

    const second = retainWorkspaceFileWatch(FOLDER, vi.fn())
    await second.ready
    expect(mocks.watchWorkspaceFiles).toHaveBeenCalledTimes(2)
    expect(mocks.unwatchWorkspaceFiles).not.toHaveBeenCalled()
    second.release()
  })

  it('asks main again for a folder it could not watch', async () => {
    mocks.watchWorkspaceFiles.mockRejectedValueOnce(new Error('Project path is not authorized.'))
    const first = retainWorkspaceFileWatch(FOLDER, vi.fn())
    await expect(first.ready).rejects.toThrow('not authorized')

    const second = retainWorkspaceFileWatch(FOLDER, vi.fn())
    await second.ready
    first.release()
    second.release()

    expect(mocks.watchWorkspaceFiles).toHaveBeenCalledTimes(2)
    expect(mocks.unwatchWorkspaceFiles).toHaveBeenCalledOnce()
  })
})
