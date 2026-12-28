import path from 'node:path'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { loadWorkspaceHandoff, loadWorkspaceHandoffModule } from '../workspace-handoff-module'
import { WORKSPACE_HANDOFF_MODULE_FILE_NAME } from '../../../utils/main-lazy-module-file-names'
import {
  WORKSPACE_HANDOFF_PEER_PACKAGES,
  WORKSPACE_HANDOFF_PEER_SOURCES,
  type WorkspaceHandoffPeers,
} from '../workspace-handoff-module-file'
import {
  provideWorkspaceHandoffPeers,
  workspaceHandoffPeer,
} from '../workspace-handoff-module-peers'

function runtime(exports: unknown) {
  const requireFile = vi.fn((_file: string) => exports)
  return {
    requireFile,
    runtime: { requireFile, flushCompileCache: () => undefined, defer: () => undefined },
  }
}

describe('the Workspace handoff module loader', () => {
  it('requires the file beside the main bundle and hands it every peer', async () => {
    const handed: WorkspaceHandoffPeers[] = []
    const api = { releaseWorkspaceHandoffSeed: () => Promise.resolve() }
    const node = runtime({
      loadWorkspaceHandoff: (peers: WorkspaceHandoffPeers) => {
        handed.push(peers)
        return Promise.resolve(api)
      },
    })

    await expect(loadWorkspaceHandoffModule(undefined, node.runtime)).resolves.toBe(api)
    expect(node.requireFile).toHaveBeenCalledWith(
      path.join(path.resolve('src/main/adapters/git'), WORKSPACE_HANDOFF_MODULE_FILE_NAME),
    )
    expect(Object.keys(handed[0] ?? {}).toSorted()).toEqual(
      [...WORKSPACE_HANDOFF_PEER_SOURCES, ...WORKSPACE_HANDOFF_PEER_PACKAGES].toSorted(),
    )
  })

  it('refuses a file that is not the module the build emits', async () => {
    const node = runtime({ releaseWorkspaceHandoffSeed: () => undefined })

    await expect(
      loadWorkspaceHandoffModule('/app/out/main/workspace-handoff-module.js', node.runtime),
    ).rejects.toThrow(
      '/app/out/main/workspace-handoff-module.js is not the Workspace handoff module',
    )
  })

  // Outside a built app, such as here, the loader imports the source the file is built from.
  it('imports the handoff itself when no build emitted the file', async () => {
    const handoff = await loadWorkspaceHandoff()

    expect(typeof handoff.applyHandoffToNewWorktree).toBe('function')
    expect(await loadWorkspaceHandoff()).toBe(handoff)
  })
})

describe('the peers inside the emitted file', () => {
  it('gives each import the module the main bundle handed over, and nothing before that', () => {
    expect(() => workspaceHandoffPeer('src/main/logger.ts')).toThrow(
      'imported src/main/logger.ts before the main bundle handed it over',
    )

    const logger = { createLogger: () => undefined }
    provideWorkspaceHandoffPeers(
      fromPartial<WorkspaceHandoffPeers>({ 'src/main/logger.ts': logger }),
    )

    expect(workspaceHandoffPeer('src/main/logger.ts')).toBe(logger)
  })
})
