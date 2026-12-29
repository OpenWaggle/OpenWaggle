import { matchBy } from '@openwaggle/ts-match'
import type { SessionHandoffWorkspaceSelection } from '@shared/types/session-organization'
import { sessionWorktreeBranchForId } from '@shared/utils/worktree'
import type { PreparedWorkspaceHandoff } from '../ports/session-workspace-handoff-service'
import { resolveWorkspaceWorktreePath } from '../services/git/session-worktree-path'

export interface ResolveHandoffWorkspaceInput {
  readonly sessionId: string
  readonly projectPath: string
  readonly workspace: SessionHandoffWorkspaceSelection
  readonly now: number
  readonly preparedHandoff?: PreparedWorkspaceHandoff
  readonly defaultStartFromOrigin?: boolean
}

function deferredHandoff(prepared?: PreparedWorkspaceHandoff) {
  return prepared?.transfer === 'deferred-new-worktree' ? prepared : undefined
}

function resolveHandoffStartFromOrigin(
  explicit: boolean | undefined,
  seedRef: string | null,
  defaultStartFromOrigin: boolean | undefined,
) {
  if (explicit !== undefined) return explicit ? 1 : 0
  if (seedRef) return 0
  return defaultStartFromOrigin === true ? 1 : 0
}

function resolveHandoffBranch(
  prepared: ReturnType<typeof deferredHandoff>,
  requestedBranch: string | undefined,
  workspaceId: string,
) {
  if (prepared?.worktreeBranch) return prepared.worktreeBranch
  const trimmed = requestedBranch?.trim()
  return trimmed || sessionWorktreeBranchForId(workspaceId)
}

function newWorktreeHandoffPlan(
  input: ResolveHandoffWorkspaceInput,
  workspace: Extract<SessionHandoffWorkspaceSelection, { mode: 'new-worktree' }>,
  prepared: ReturnType<typeof deferredHandoff>,
) {
  const id = prepared?.workspaceId ?? `workspace-${globalThis.crypto.randomUUID()}`
  const seedRef = prepared?.snapshotRef ?? null
  const seedBaseRef = prepared?.sourceHead ?? null
  return {
    id,
    kind: 'managed-worktree' as const,
    workingPath: prepared?.workingPath ?? resolveWorkspaceWorktreePath(input.projectPath, id),
    lifecycleState: 'pending' as const,
    worktreeBranch: resolveHandoffBranch(prepared, workspace.branch, id),
    worktreeBaseRef: seedBaseRef ?? workspace.baseRef ?? null,
    seedRef,
    seedBaseRef,
    seedState: seedRef ? ('pending' as const) : ('none' as const),
    startFromOrigin: resolveHandoffStartFromOrigin(
      workspace.startFromOrigin,
      seedRef,
      input.defaultStartFromOrigin,
    ),
  }
}

export function newWorkspacePlan(input: ResolveHandoffWorkspaceInput) {
  const prepared = deferredHandoff(input.preparedHandoff)
  return matchBy(input.workspace, 'mode')
    .with('local', () => ({
      id: `workspace-${globalThis.crypto.randomUUID()}`,
      kind: 'local' as const,
      workingPath: input.projectPath,
      lifecycleState: 'ready' as const,
      worktreeBranch: null,
      worktreeBaseRef: null,
      seedRef: null,
      seedBaseRef: null,
      seedState: 'none' as const,
      startFromOrigin: 0,
    }))
    .with('new-worktree', (workspace) => newWorktreeHandoffPlan(input, workspace, prepared))
    .with('existing', () => {
      throw new Error('An existing Workspace must be loaded rather than planned.')
    })
    .exhaustive()
}
