import { SESSION_FOLDER_MISSING_MESSAGE } from '@shared/domain/session-worktree-messages'
import type { ActionCatalog } from '@shared/types/action-definitions'
import { describe, expect, it, vi } from 'vitest'
import type { ActionRunWorkspace } from '../../../ports/action-run-service'
import {
  ManagedWorkspacePreparation,
  type PreparationDependencies,
} from '../managed-workspace-preparation'
import type { StoredWorkspacePreparation } from '../preparation-persistence'

const workspace: ActionRunWorkspace = {
  workspaceId: 'gone',
  projectPath: '/repo',
  workspacePath: '/repo/deleted-worktree',
}
const catalog: ActionCatalog = {
  revision: 'one',
  actions: [],
  profiles: [{ source: 'local', definition: { id: 'default', name: 'Default' } }],
  preparation: [],
}

function engine() {
  const storage = new Map<string, StoredWorkspacePreparation>()
  const deps: PreparationDependencies = {
    persistence: {
      read: async (id) => storage.get(id) ?? null,
      list: async () => [...storage.values()],
      write: async (state) => {
        storage.set(state.workspaceId, structuredClone(state))
      },
    },
    catalog: async () => catalog,
    execute: vi.fn(),
    acquireLiveness: () => () => undefined,
    inspectLinkedWorktree: async () => 'not-a-worktree' as const,
  }
  return { engine: new ManagedWorkspacePreparation(deps), deps }
}

/*
 * QA round 5 (P6-14): Workspace setup of a Session whose worktree was deleted showed
 * "Current project configuration: ENOENT: no such file or directory, realpath …".
 */
describe('Workspace preparation of a deleted Workspace folder', () => {
  it('names the missing folder instead of passing on the file error', async () => {
    const test = engine()
    await test.engine.capture(workspace)
    const gone = Object.assign(
      new Error(`ENOENT: no such file or directory, realpath '${workspace.workspacePath}'`),
      { code: 'ENOENT', path: workspace.workspacePath },
    )
    vi.spyOn(test.deps, 'catalog').mockRejectedValue(gone)

    const read = await test.engine.read(workspace)

    expect(read?.catalogError).toBe(SESSION_FOLDER_MISSING_MESSAGE)
    expect(read?.catalogErrorCode).toBe('folder-missing')
  })

  it('keeps any other catalog failure as it was', async () => {
    const test = engine()
    await test.engine.capture(workspace)
    vi.spyOn(test.deps, 'catalog').mockRejectedValue(new Error('Invalid actions.json'))

    const read = await test.engine.read(workspace)

    expect(read?.catalogError).toBe('Invalid actions.json')
    expect(read?.catalogErrorCode).toBeUndefined()
  })
})
