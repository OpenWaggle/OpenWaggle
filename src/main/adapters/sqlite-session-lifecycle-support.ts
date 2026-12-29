import type * as SqlClient from 'effect/sql/SqlClient'
import {
  SESSION_LIFECYCLE_CONTRACT_VERSION,
  type SessionLifecycleOutcome,
} from '@shared/types/session-lifecycle'
import type { WorkspaceResourceKind } from '@shared/types/workspace-resource'
import * as Effect from 'effect/Effect'
import { SessionLifecycleRepositoryError } from '../errors'
import type {
  ProvisionedChatFolderWorkspace,
  ProvisionedProjectWorkspace,
  SessionLifecycleRepositoryShape,
  SessionLifecycleWorkspacePlan,
} from '../ports/session-lifecycle-repository'

type ExecuteInput = Parameters<SessionLifecycleRepositoryShape['execute']>[0]
export interface LifecycleWorkspaceRow {
  readonly id: string
  /** Null only for a Chat folder, which belongs to no project (ADR 0076). */
  readonly project_path: string | null
  readonly kind: WorkspaceResourceKind
  readonly working_path: string
  readonly lifecycle_state: string
  readonly worktree_base_ref: string | null
  readonly worktree_start_from_origin: number
}

function lifecycleSupportError(operation: string, cause: unknown) {
  return new SessionLifecycleRepositoryError({ operation, cause })
}

function resolveProvisionedLocalWorkspace(
  sql: SqlClient.SqlClient,
  workspace: ProvisionedProjectWorkspace,
  now: number,
) {
  return Effect.gen(function* () {
    yield* sql`
      INSERT INTO workspace_resources (
        id, project_path, kind, working_path, lifecycle_state, worktree_branch,
        worktree_base_ref, worktree_start_from_origin, created_at, updated_at
      ) VALUES (
        ${workspace.id}, ${workspace.projectPath}, ${workspace.kind}, ${workspace.workingPath},
        ${workspace.lifecycleState}, ${workspace.worktreeBranch ?? null},
        ${workspace.worktreeBaseRef ?? null}, ${workspace.worktreeStartFromOrigin ? 1 : 0},
        ${now}, ${now}
      )
      ON CONFLICT (project_path, working_path) DO NOTHING
    `
    const rows = yield* sql<LifecycleWorkspaceRow>`
      SELECT
        id, project_path, kind, working_path, lifecycle_state,
        worktree_base_ref, worktree_start_from_origin
      FROM workspace_resources
      WHERE project_path = ${workspace.projectPath}
        AND working_path = ${workspace.workingPath}
      LIMIT 1
    `
    const resolved = rows[0]
    if (resolved?.kind !== 'local' || resolved.lifecycle_state !== 'ready') {
      return yield* Effect.fail(
        lifecycleSupportError('local-workspace-conflict', {
          projectPath: workspace.projectPath,
          workingPath: workspace.workingPath,
        }),
      )
    }
    return resolved
  })
}

export function resolveLifecycleWorkspace(
  sql: SqlClient.SqlClient,
  plan: SessionLifecycleWorkspacePlan,
  parentSessionId: string | undefined,
  now: number,
) {
  return Effect.gen(function* () {
    if (plan.mode === 'parent') {
      if (!parentSessionId) {
        return yield* Effect.fail(
          lifecycleSupportError('parent-session-required-for-workspace', { plan }),
        )
      }
      const rows = yield* sql<LifecycleWorkspaceRow>`
        SELECT
          workspace_resources.id,
          workspace_resources.project_path,
          workspace_resources.kind,
          workspace_resources.working_path,
          workspace_resources.lifecycle_state,
          workspace_resources.worktree_base_ref,
          workspace_resources.worktree_start_from_origin
        FROM session_workspace_bindings
        JOIN workspace_resources
          ON workspace_resources.id = session_workspace_bindings.workspace_id
        WHERE session_workspace_bindings.session_id = ${parentSessionId}
        LIMIT 1
      `
      if (!rows[0]) {
        return yield* Effect.fail(
          lifecycleSupportError('parent-workspace-binding-not-found', { parentSessionId }),
        )
      }
      return rows[0]
    }
    if (plan.mode === 'existing') {
      const rows = yield* sql<LifecycleWorkspaceRow>`
        SELECT
          id, project_path, kind, working_path, lifecycle_state,
          worktree_base_ref, worktree_start_from_origin
        FROM workspace_resources
        WHERE id = ${plan.workspaceId}
          AND lifecycle_state = ${'ready'}
        LIMIT 1
      `
      if (!rows[0]) {
        return yield* Effect.fail(
          lifecycleSupportError('workspace-not-found', { workspaceId: plan.workspaceId }),
        )
      }
      return rows[0]
    }
    const workspace = plan.workspace
    if (workspace.kind === 'local') {
      return yield* resolveProvisionedLocalWorkspace(sql, workspace, now)
    }
    return yield* insertProvisionedWorkspace(sql, workspace, now)
  })
}

function worktreeInsertColumns(
  workspace: ProvisionedProjectWorkspace | ProvisionedChatFolderWorkspace,
) {
  if (workspace.kind !== 'managed-worktree') {
    return {
      branch: null,
      baseRef: null,
      startFromOrigin: 0,
      seedRef: null,
      seedBaseRef: null,
      seedState: 'none',
    }
  }
  return {
    branch: workspace.worktreeBranch ?? null,
    baseRef: workspace.worktreeBaseRef ?? null,
    startFromOrigin: workspace.worktreeStartFromOrigin ? 1 : 0,
    seedRef: workspace.handoffSeedRef ?? null,
    seedBaseRef: workspace.handoffSeedBaseRef ?? null,
    seedState: workspace.handoffSeedState ?? 'none',
  }
}

/** A new managed worktree or Chat folder: each has a Workspace resource of its own. */
function insertProvisionedWorkspace(
  sql: SqlClient.SqlClient,
  workspace: ProvisionedProjectWorkspace | ProvisionedChatFolderWorkspace,
  now: number,
) {
  const columns = worktreeInsertColumns(workspace)
  return Effect.gen(function* () {
    yield* sql`
      INSERT INTO workspace_resources (
        id, project_path, kind, working_path, lifecycle_state, worktree_branch,
        worktree_base_ref, worktree_start_from_origin,
        handoff_seed_ref, handoff_seed_base_ref, handoff_seed_state,
        created_at, updated_at
      ) VALUES (
        ${workspace.id}, ${workspace.projectPath}, ${workspace.kind}, ${workspace.workingPath},
        ${workspace.lifecycleState}, ${columns.branch},
        ${columns.baseRef}, ${columns.startFromOrigin},
        ${columns.seedRef}, ${columns.seedBaseRef}, ${columns.seedState},
        ${now}, ${now}
      )
    `
    return {
      id: workspace.id,
      project_path: workspace.projectPath,
      kind: workspace.kind,
      working_path: workspace.workingPath,
      lifecycle_state: workspace.lifecycleState,
      worktree_base_ref: columns.baseRef,
      worktree_start_from_origin: columns.startFromOrigin,
    } satisfies LifecycleWorkspaceRow
  })
}

export function lifecycleResponse(
  input: Pick<ExecuteInput, 'request'>,
  replayed: boolean,
  outcome: SessionLifecycleOutcome,
) {
  return {
    contractVersion: SESSION_LIFECYCLE_CONTRACT_VERSION,
    requestId: input.request.requestId,
    idempotencyKey: input.request.idempotencyKey,
    replayed,
    outcome,
  }
}

export function storeLifecycleOutcome(
  sql: SqlClient.SqlClient,
  input: ExecuteInput,
  scope: string,
  requestJson: string,
  outcome: SessionLifecycleOutcome,
) {
  return sql`
    INSERT INTO session_operations (
      caller_id, operation, target_scope, idempotency_key, request_json,
      status, outcome_json, created_at, updated_at
    ) VALUES (
      ${input.callerId}, ${input.request.command.operation}, ${scope},
      ${input.request.idempotencyKey}, ${requestJson}, ${'completed'},
      ${JSON.stringify(outcome)}, ${input.now}, ${input.now}
    )
  `
}
