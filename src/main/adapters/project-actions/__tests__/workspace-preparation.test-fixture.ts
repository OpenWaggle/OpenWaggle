import type { ActionCatalog } from '@shared/types/action-definitions'
import { type Mock, vi } from 'vitest'
import type { ActionRunWorkspace } from '../../../ports/action-run-service'
import {
  ManagedWorkspacePreparation,
  type PreparationDependencies,
} from '../managed-workspace-preparation'
import type { StoredWorkspacePreparation } from '../preparation-persistence'

export const workspace: ActionRunWorkspace = {
  workspaceId: 'first',
  projectPath: '/repo',
  workspacePath: '/repo/worktree',
}
export interface PreparationFixture {
  readonly engine: ManagedWorkspacePreparation
  readonly deps: PreparationDependencies
  readonly execute: Mock<PreparationDependencies['execute']>
  readonly release: Mock<() => void>
  readonly storage: Map<string, StoredWorkspacePreparation>
  readonly change: (next: ActionCatalog) => void
  readonly catalog: () => ActionCatalog
}

/** A preparation engine over memory storage, a catalog with one setup command, and a fake run. */
export function fixture() {
  const storage = new Map<string, StoredWorkspacePreparation>()
  let catalog: ActionCatalog = {
    revision: 'one',
    actions: [],
    profiles: [{ source: 'local', definition: { id: 'default', name: 'Default' } }],
    preparation: [
      {
        source: 'local',
        review: 'enabled',
        definition: {
          id: 'setup',
          profileId: 'default',
          phase: 'setup',
          invocation: { type: 'command', command: 'export TEST_READY=yes', directory: '.' },
        },
      },
    ],
  }
  const execute = vi.fn<PreparationDependencies['execute']>(async ({ onOutput }) => {
    onOutput('ready\n')
    return { exitCode: 0, environment: { TEST_READY: 'yes' } }
  })
  const release = vi.fn<() => void>()
  const persistence = {
    read: async (id: string) => storage.get(id) ?? null,
    list: async () => [...storage.values()],
    write: async (state: StoredWorkspacePreparation, revision: number) => {
      if ((storage.get(state.workspaceId)?.revision ?? 0) !== revision) {
        throw new Error('revision conflict')
      }
      storage.set(state.workspaceId, structuredClone(state))
    },
  }
  const deps: PreparationDependencies = {
    persistence,
    catalog: async () => catalog,
    execute,
    acquireLiveness: () => release,
    inspectLinkedWorktree: async () => 'not-a-worktree' as const,
  }
  const result: PreparationFixture = {
    engine: new ManagedWorkspacePreparation(deps),
    deps,
    execute,
    release,
    storage,
    change: (next: ActionCatalog) => {
      catalog = next
    },
    catalog: () => catalog,
  }
  return result
}
