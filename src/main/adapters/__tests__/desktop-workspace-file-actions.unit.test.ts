import { realpath } from 'node:fs/promises'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WorkspaceFileDesktopActions,
  type WorkspaceFileDesktopActionsShape,
} from '../../ports/workspace-file-desktop-actions'
import {
  createWorkspaceFileFixture,
  removeWorkspaceFileFixture,
} from './filesystem-workspace-file-service-test-harness'

const desktopUi = vi.hoisted(() => ({
  openInExternalEditor: vi.fn(async (_request: unknown) => {}),
  showItemInFolder: vi.fn((_targetPath: string) => {}),
}))
vi.mock('../../desktop-ui', () => desktopUi)

const { DesktopWorkspaceFileActionsLive } = await import('../desktop-workspace-file-actions')

function runWithDesktopActions<A>(
  use: (actions: WorkspaceFileDesktopActionsShape) => Effect.Effect<A, unknown>,
) {
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* use(yield* WorkspaceFileDesktopActions)
    }).pipe(Effect.provide(DesktopWorkspaceFileActionsLive)),
  )
}

describe('DesktopWorkspaceFileActionsLive', () => {
  let temporaryRoot = ''
  let projectPath = ''

  beforeEach(async () => {
    ;({ temporaryRoot, projectPath } = await createWorkspaceFileFixture())
    desktopUi.openInExternalEditor.mockClear()
    desktopUi.showItemInFolder.mockClear()
  })

  afterEach(async () => {
    await removeWorkspaceFileFixture(temporaryRoot)
  })

  it('accepts only absolute regular-file targets for external-editor launches', async () => {
    await expect(
      runWithDesktopActions((actions) =>
        actions.openAbsoluteFile({ path: 'src/alpha.ts', editor: 'vscode' }),
      ),
    ).rejects.toThrow('File path must be absolute')

    await expect(
      runWithDesktopActions((actions) =>
        actions.openAbsoluteFile({ path: projectPath, editor: 'vscode' }),
      ),
    ).rejects.toThrow('Path must resolve to a file')
    expect(desktopUi.openInExternalEditor).not.toHaveBeenCalled()
  })

  // QA of PR #640: the files panel's open and reveal run in the window, with its own desktop UI.
  it("opens and reveals a project's file with the window's own desktop UI", async () => {
    await runWithDesktopActions((actions) =>
      actions.openFile({ projectPath, path: 'src/alpha.ts', editor: 'zed', line: 3 }),
    )
    await runWithDesktopActions((actions) => actions.revealEntry({ projectPath, path: 'src' }))

    const realProject = await realpath(projectPath)
    expect(desktopUi.openInExternalEditor).toHaveBeenCalledWith({
      editor: 'zed',
      filePath: path.join(realProject, 'src', 'alpha.ts'),
      line: 3,
    })
    expect(desktopUi.showItemInFolder).toHaveBeenCalledWith(path.join(realProject, 'src'))
  })
})
