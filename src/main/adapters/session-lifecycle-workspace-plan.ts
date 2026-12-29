import type * as SqlClient from 'effect/sql/SqlClient'
import type { ResolvedAgentDefinitionSnapshot } from '@shared/types/agent-definition'
import {
  isChatLifecycleCommand,
  type ProjectLifecycleCommand,
  type SessionLifecycleCommand,
} from '@shared/types/session-lifecycle'
import { sessionWorktreeBranchForId } from '@shared/utils/worktree'
import * as Effect from 'effect/Effect'
import { SessionLifecyclePreparationError } from '../errors'
import type { PrepareSessionLifecycleInput } from '../ports/session-lifecycle-preparation-service'
import type { SessionLifecycleWorkspacePlan } from '../ports/session-lifecycle-repository'
import { resolveWorkspaceWorktreePath } from '../services/git/session-worktree-path'
import { platformPath } from '../platform/platform-services'

interface SourceRow {
  /** Null for a Chat, which belongs to no project (ADR 0076). */
  readonly project_path: string | null
  readonly workspace_kind: string | null
  readonly working_path: string | null
}

/**
 * Where a lifecycle command's new Session is rooted. `rootPath` is the project, or for a Worker of
 * a Chat the Chat folder it shares (ADR 0076); settings, Agent definitions and the Pi session are
 * read there, so a Chat's Worker reads the app-wide ones as its Chat does.
 */
export interface LifecycleRoot {
  readonly rootPath: string
  /** The new Session joins a Chat's Hive: it has no project and works in the Chat folder. */
  readonly chat: boolean
}

interface WorkspaceRow {
  readonly id: string
}

function preparationError(operation: string, cause: unknown) {
  return new SessionLifecyclePreparationError({ operation, cause })
}

export function lifecycleRootForCommand(
  sql: SqlClient.SqlClient,
  command: ProjectLifecycleCommand,
) {
  if (command.operation !== 'spawn' && command.operation !== 'fork') {
    return Effect.succeed<LifecycleRoot>({ rootPath: command.projectPath, chat: false })
  }
  const sourceSessionId =
    command.operation === 'spawn' ? command.parentSessionId : command.sourceSessionId
  return Effect.gen(function* () {
    const rows = yield* sql<SourceRow>`
      SELECT sessions.project_path, workspace_resources.kind AS workspace_kind,
        workspace_resources.working_path
      FROM sessions
      LEFT JOIN session_workspace_bindings
        ON session_workspace_bindings.session_id = sessions.id
      LEFT JOIN workspace_resources
        ON workspace_resources.id = session_workspace_bindings.workspace_id
      WHERE sessions.id = ${sourceSessionId}
      LIMIT 1
    `
    const source = rows[0]
    if (!source) {
      return yield* Effect.fail(preparationError('resolve-source-project', { sourceSessionId }))
    }
    if (source.project_path !== null) {
      return { rootPath: source.project_path, chat: false } satisfies LifecycleRoot
    }
    // A Chat's Workers share its Chat folder (ADR 0076). A fork of a Chat is prepared before this
    // (`forkedChatTitle`), and any other Session with no project has no Workspace to fork or
    // spawn into, so both are refused rather than given a project they do not have.
    if (
      command.operation === 'spawn' &&
      source.workspace_kind === 'chat-folder' &&
      source.working_path !== null
    ) {
      return { rootPath: source.working_path, chat: true } satisfies LifecycleRoot
    }
    return yield* Effect.fail(
      preparationError('source-session-has-no-project', { sourceSessionId }),
    )
  })
}

/**
 * The title of the Chat a fork starts from, or null when the command is no fork of a Chat. A fork
 * of a Chat (the Session that owns a Chat folder, not a Worker sharing it) is a new Chat in a Chat
 * folder of its own (ADR 0106): Ask other models forks a Chat that way, once for each model.
 */
export function forkedChatTitle(sql: SqlClient.SqlClient, command: SessionLifecycleCommand) {
  if (command.operation !== 'fork') return Effect.succeed(null)
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly title: string }>`
      SELECT sessions.title
      FROM sessions
      JOIN session_chat_folders ON session_chat_folders.session_id = sessions.id
      WHERE sessions.id = ${command.sourceSessionId} AND sessions.project_path IS NULL
      LIMIT 1
    `
    return rows[0]?.title ?? null
  })
}

function localWorkspacePlan(
  sql: SqlClient.SqlClient,
  projectPath: string,
  allocatedWorkspaceId: string,
) {
  return Effect.gen(function* () {
    const rows = yield* sql<WorkspaceRow>`
      SELECT id
      FROM workspace_resources
      WHERE project_path = ${projectPath}
        AND kind = 'local'
        AND working_path = ${projectPath}
      LIMIT 1
    `
    return rows[0]
      ? ({ mode: 'existing', workspaceId: rows[0].id } as const)
      : ({
          mode: 'provisioned',
          workspace: {
            id: allocatedWorkspaceId,
            projectPath,
            kind: 'local',
            workingPath: projectPath,
            lifecycleState: 'ready',
          },
        } as const)
  })
}

interface ProjectWorkspaceRow {
  readonly id: string
  readonly kind: string
  readonly working_path: string
  readonly lifecycle_state: string
}

/** Whether `directory` is `root` or somewhere below it. */
function isWithin(directory: string, root: string) {
  const path = platformPath()
  const relative = path.relative(root, directory)
  const escapes = relative === '..' || relative.startsWith(`..${path.sep}`)
  return relative === '' || (!escapes && !path.isAbsolute(relative))
}

/**
 * The `current` Workspace is the one the caller works in: an agent's exact Workspace, or the
 * Workspace containing a CLI caller's directory. A caller elsewhere (another project, or a
 * directory OpenWaggle does not manage) has no current Workspace for this project, so the
 * named project's own checkout is used. A caller inside a worktree that is not ready is
 * refused rather than silently moved to the checkout.
 */
function currentWorkspacePlan(
  sql: SqlClient.SqlClient,
  input: PrepareSessionLifecycleInput,
  projectPath: string,
) {
  const workingDirectory = input.initiatingWorkingDirectory
  if (!workingDirectory || workingDirectory === projectPath) {
    return localWorkspacePlan(sql, projectPath, input.identities.workspaceId)
  }
  return Effect.gen(function* () {
    const rows = yield* sql<ProjectWorkspaceRow>`
      SELECT id, kind, working_path, lifecycle_state
      FROM workspace_resources
      WHERE project_path = ${projectPath}
    `
    const containing = rows
      .filter((row) => isWithin(workingDirectory, row.working_path))
      .sort((left, right) => right.working_path.length - left.working_path.length)[0]
    if (containing?.lifecycle_state === 'ready') {
      return { mode: 'existing', workspaceId: containing.id } as const
    }
    if (containing?.kind === 'managed-worktree') {
      return yield* Effect.fail(
        preparationError(
          'initiating-workspace-not-ready',
          new Error(
            containing.lifecycle_state === 'failed' || containing.lifecycle_state === 'missing'
              ? `The worktree at ${containing.working_path} is ${containing.lifecycle_state}. Run from the project checkout, or pass --workspace local.`
              : `The worktree at ${containing.working_path} is ${containing.lifecycle_state}. Wait until it is ready, or pass --workspace local.`,
          ),
        ),
      )
    }
    return yield* localWorkspacePlan(sql, projectPath, input.identities.workspaceId)
  })
}

function selectedWorkspace(
  command: ProjectLifecycleCommand,
  definition: ResolvedAgentDefinitionSnapshot | undefined,
) {
  if (command.workspace) return command.workspace
  const definitionWorkspace = definition?.workspace
  if (command.operation === 'spawn') {
    return definitionWorkspace ? { mode: definitionWorkspace } : { mode: 'share-parent' as const }
  }
  if (command.operation === 'fork') return { mode: 'share-source' as const }
  return definitionWorkspace === 'local' || definitionWorkspace === 'new-worktree'
    ? { mode: definitionWorkspace }
    : { mode: 'current' as const }
}

/**
 * A Worker of a Chat works in the Chat folder it shares with its parent; every other Workspace
 * needs a repository, which a Chat does not have (ADR 0076). The refusal tells the agent why and
 * what to send instead, since it reads this text in the Hive tool result.
 */
function chatWorkerWorkspacePlan(selection: ReturnType<typeof selectedWorkspace>) {
  if (selection.mode === 'share-parent') {
    return Effect.succeed<SessionLifecycleWorkspacePlan>({ mode: 'parent' })
  }
  return Effect.fail(
    preparationError(
      'chat-has-no-repository',
      new Error(
        `A Chat has no repository, so its Worker cannot use the ${selection.mode} Workspace. A Worker of a Chat works in the Chat folder: leave workspace out, or pass share-parent.`,
      ),
    ),
  )
}

export function prepareLifecycleWorkspacePlan(
  sql: SqlClient.SqlClient,
  input: PrepareSessionLifecycleInput,
  root: LifecycleRoot,
  definition: ResolvedAgentDefinitionSnapshot | undefined,
  defaultStartFromOrigin?: boolean,
) {
  const command = input.request.command
  const projectPath = root.rootPath
  // A Chat's Workspace is the Chat folder its preparation makes, never one of a project's.
  if (isChatLifecycleCommand(command)) {
    return Effect.fail(preparationError('chat-has-no-project-workspace', { projectPath }))
  }
  const selection = selectedWorkspace(command, definition)
  if (root.chat) return chatWorkerWorkspacePlan(selection)
  if (
    (command.operation === 'spawn' && selection.mode === 'share-parent') ||
    (command.operation === 'fork' && selection.mode === 'share-source')
  ) {
    return Effect.succeed<SessionLifecycleWorkspacePlan>({ mode: 'parent' })
  }
  if (selection.mode === 'existing') {
    return Effect.succeed<SessionLifecycleWorkspacePlan>({
      mode: 'existing',
      workspaceId: selection.workspaceId,
    })
  }
  if (selection.mode === 'new-worktree') {
    const startFromOrigin =
      'startFromOrigin' in selection && selection.startFromOrigin !== undefined
        ? selection.startFromOrigin
        : defaultStartFromOrigin
    return Effect.succeed<SessionLifecycleWorkspacePlan>({
      mode: 'provisioned',
      workspace: {
        id: input.identities.workspaceId,
        projectPath,
        kind: 'managed-worktree',
        workingPath: resolveWorkspaceWorktreePath(projectPath, input.identities.workspaceId),
        lifecycleState: 'pending',
        worktreeBranch: sessionWorktreeBranchForId(input.identities.workspaceId),
        ...('baseRef' in selection && selection.baseRef
          ? { worktreeBaseRef: selection.baseRef }
          : {}),
        ...(startFromOrigin !== undefined ? { worktreeStartFromOrigin: startFromOrigin } : {}),
      },
    })
  }
  if (selection.mode === 'current') return currentWorkspacePlan(sql, input, projectPath)
  return localWorkspacePlan(sql, projectPath, input.identities.workspaceId)
}
