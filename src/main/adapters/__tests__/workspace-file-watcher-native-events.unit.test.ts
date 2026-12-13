import type { WorkspaceFilesChangedEvent } from '@shared/types/workspace-files'
import { WORKSPACE_FILES_CHANGED_PATH_LIMIT } from '@shared/utils/workspace-files-changed'
import { describe, expect, it, vi } from 'vitest'
import type { WorkspaceFileWatchSubscriber } from '../../ports/workspace-file-service'

type NativeListener = (event: string, name: string | null) => void

const native = vi.hoisted(() => {
  const listeners: NativeListener[] = []
  return { listeners }
})

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  watch: (_root: string, _options: unknown, listener: NativeListener) => {
    native.listeners.push(listener)
    return { on: () => undefined, close: () => undefined, removeListener: () => undefined }
  },
}))
vi.mock('../workspace-git-ignore-filter', () => ({
  WorkspaceGitIgnoreFilter: { create: async () => undefined },
}))
vi.mock('../workspace-file-index', () => ({
  invalidateWorkspaceFileIndex: vi.fn(),
}))

const { setWorkspaceWatcherPlatformForTests, unwatchWorkspaceFiles, watchWorkspaceFiles } =
  await import('../workspace-file-watcher')

describe('native workspace watcher events (review R5 P3-3)', () => {
  it('reports an event without a path (a Windows buffer overflow) as an overflow', async () => {
    setWorkspaceWatcherPlatformForTests('win32')
    const events: WorkspaceFilesChangedEvent[] = []
    const subscriber: WorkspaceFileWatchSubscriber = {
      id: 'stream-1',
      deliver: (event) => {
        events.push(event)
      },
      isClosed: () => false,
    }
    await watchWorkspaceFiles('/project/burst', subscriber)

    native.listeners[0]?.('rename', null)

    await vi.waitFor(() => expect(events).toEqual([expect.objectContaining({ overflow: true })]))
    await unwatchWorkspaceFiles('/project/burst', subscriber.id)
  })

  // A checkout or build touches thousands of files at once; the window must get one event that
  // says "read the listing again", never one frame per file.
  it('reports a burst of 5,000 changes as one overflow event', async () => {
    setWorkspaceWatcherPlatformForTests('win32')
    const events: WorkspaceFilesChangedEvent[] = []
    const subscriber: WorkspaceFileWatchSubscriber = {
      id: 'stream-2',
      deliver: (event) => {
        events.push(event)
      },
      isClosed: () => false,
    }
    await watchWorkspaceFiles('/project/checkout', subscriber)
    const listener = native.listeners.at(-1)

    for (let index = 0; index < 5_000; index += 1) listener?.('change', `src/file-${index}.ts`)

    await vi.waitFor(() => expect(events).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(events).toHaveLength(1)
    expect(events[0]?.overflow).toBe(true)
    expect(events[0]?.paths).toHaveLength(WORKSPACE_FILES_CHANGED_PATH_LIMIT)
    await unwatchWorkspaceFiles('/project/checkout', subscriber.id)
  })
})
