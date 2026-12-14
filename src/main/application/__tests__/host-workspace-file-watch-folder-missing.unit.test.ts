import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { SESSION_FOLDER_MISSING_MESSAGE } from '@shared/domain/session-worktree-messages'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { describe, expect, it, vi } from 'vitest'
import { WorkspaceFileService } from '../../ports/workspace-file-service'
import { WorkspaceProjectAuthorization } from '../../ports/workspace-project-authorization'
import { validateAuthorizedProjectPath } from '../../utils/project-path-validation'
import type { HostMachineDispatchContext } from '../host-machine-connection'
import { watchWorkspaceFilesOperation } from '../host-workspace-file-watch'

/*
 * QA round 21: with a Session worktree removed outside OpenWaggle, each Files panel watch was a
 * refusal the window logged (ENOENT from realpath).
 */
describe('a Files panel watch of a Session folder that is gone', () => {
  it('answers with the Host sentence, opening no stream and starting no watcher', async () => {
    const gone = path.join(tmpdir(), `openwaggle-removed-worktree-${randomUUID()}`)
    const openStream = vi.fn()
    const watch = vi.fn()
    const context = fromPartial<HostMachineDispatchContext>({
      connection: { connectionId: 'connection-1', openStream },
    })

    const answer = await Effect.runPromise(
      watchWorkspaceFilesOperation(gone, context).pipe(
        Effect.provideService(WorkspaceFileService, fromPartial({ watch })),
        Effect.provideService(WorkspaceProjectAuthorization, {
          authorize: (projectPath) => validateAuthorizedProjectPath(projectPath, [process.cwd()]),
          projectOfWorkspace: (authorizedPath) => Effect.succeed(authorizedPath),
        }),
      ),
    )

    expect(answer).toEqual({ type: 'folder-missing', message: SESSION_FOLDER_MISSING_MESSAGE })
    expect(openStream).not.toHaveBeenCalled()
    expect(watch).not.toHaveBeenCalled()
  })
})
