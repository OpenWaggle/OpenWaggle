import type {
  ActionManagementRequest,
  ActionManagementResult,
} from '@shared/types/action-management'
import type { GitWorktreeMutationResult } from '@shared/types/git'
import type { SessionHostEventEnvelope } from '@shared/types/session-host-event'
import type {
  AutomaticWorktreeRemovalLog,
  AutomaticWorktreeRemovalSettings,
  WorktreeInventory,
  WorktreeInventoryEntry,
  WorktreeInventoryOptions,
  WorktreeMeasurement,
} from '@shared/types/worktree-inventory'
import type { WorktreeRemovalPreview } from '@shared/types/worktree-usage'
import { screen, within } from '@testing-library/react'
import { vi } from 'vitest'

export const PROJECT = '/project'
export const OTHER_PROJECT = '/other'
export const MEGABYTE = 1024 * 1024

export function entry(overrides: Partial<WorktreeInventoryEntry> & { readonly path: string }) {
  return {
    projectPath: PROJECT,
    branch: `ow${overrides.path}`,
    managed: true,
    sessions: [],
    blockers: [],
    uncommittedChangeCount: 0,
    unpublishedCommitCount: 0,
    archivedAt: null,
    group: 'safe',
    attention: [],
    automaticRemoval: { kind: 'not-applicable' },
    ...overrides,
  } satisfies WorktreeInventoryEntry
}

export function inventory(entries: readonly WorktreeInventoryEntry[]) {
  const result: WorktreeInventory = {
    projects: [
      { projectPath: PROJECT, name: 'project', opened: true },
      { projectPath: OTHER_PROJECT, name: 'other', opened: false },
    ],
    entries,
    problems: [],
  }
  return result
}

/** The preview the removal dialog reads, for a worktree nothing uses. */
export function preview(
  request: ActionManagementRequest,
  overrides: Partial<WorktreeRemovalPreview> = {},
) {
  const path = request.operation.type === 'worktree-removal-preview' ? request.operation.path : ''
  const result: ActionManagementResult = {
    type: 'worktree-removal-preview',
    usage: { path, sessions: [], blockers: [] },
    branch: 'ow/branch',
    unpublishedCommitCount: 0,
    ...overrides,
  }
  return result
}

export function createWorktreeApiMocks() {
  let hostEventListener: ((event: SessionHostEventEnvelope) => void) | null = null
  return {
    getWorktreeInventory:
      vi.fn<(options?: WorktreeInventoryOptions) => Promise<WorktreeInventory>>(),
    measureWorktree: vi.fn<(projectPath: string, path: string) => Promise<WorktreeMeasurement>>(
      async (_projectPath, path) => ({ path, reclaimableBytes: MEGABYTE, measuredAt: 1 }),
    ),
    archiveAndRemoveWorktree: vi.fn<() => Promise<GitWorktreeMutationResult>>(async () => ({
      ok: true,
      message: 'Removed.',
      path: '/wt',
    })),
    removeGitWorktree: vi.fn<() => Promise<GitWorktreeMutationResult>>(async () => ({
      ok: true,
      message: 'Removed.',
      path: '/wt',
    })),
    getAutomaticWorktreeRemovalLog: vi.fn<() => Promise<AutomaticWorktreeRemovalLog>>(async () => ({
      lastCheckedAt: null,
      runs: [],
      unannouncedRunIds: [],
    })),
    manageProjectActions: vi.fn<
      (request: ActionManagementRequest) => Promise<ActionManagementResult>
    >(async (request) => preview(request)),
    revealPath: vi.fn(async () => undefined),
    selectProjectFolder: vi.fn<() => Promise<string | null>>(async () => null),
    onSessionHostEvent: vi.fn((listener: (event: SessionHostEventEnvelope) => void) => {
      hostEventListener = listener
      return () => {
        if (hostEventListener === listener) hostEventListener = null
      }
    }),
    emitHostEvent: (payload: SessionHostEventEnvelope['payload']) => {
      hostEventListener?.({
        cursor: { hostInstanceId: 'host', sequence: 1 },
        timestamp: 1,
        payload,
      })
    },
  }
}

export function createPreferencesMock(
  overrides: { readonly worktreesDirectory?: string | null } = {},
) {
  const rule: AutomaticWorktreeRemovalSettings = { enabled: false, archivedDays: 30 }
  const worktreesDirectory: string | null = overrides.worktreesDirectory ?? null
  const worktreeBranchNamingMode: 'prefix' | 'custom' | 'off' = 'prefix'
  const state = {
    settings: {
      projectPath: PROJECT,
      defaultWorkspaceKind: 'local',
      newWorktreesStartFromOrigin: true,
      fastWorktreeCheckout: true,
      worktreeBranchNamingMode,
      worktreeBranchPrefix: 'ow',
      worktreeBranchCustomInstructions: '',
      worktreesDirectory,
      automaticWorktreeRemoval: rule,
    },
    setDefaultWorkspaceKind: vi.fn(async () => undefined),
    setNewWorktreesStartFromOrigin: vi.fn(async () => undefined),
    setFastWorktreeCheckout: vi.fn(async () => undefined),
    setWorktreeBranchNamingMode: vi.fn(async () => undefined),
    setWorktreeBranchPrefix: vi.fn(async () => undefined),
    setWorktreeBranchCustomInstructions: vi.fn(async () => undefined),
    setWorktreesDirectory: vi.fn(async () => undefined),
    setAutomaticWorktreeRemoval: vi.fn(async () => undefined),
  }
  return state
}

/** The list item for a worktree, found by its title. */
export async function rowTitled(title: string) {
  const row = (await screen.findByText(title)).closest('li')
  if (!row) throw new Error(`no row titled ${title}`)
  return within(row)
}
