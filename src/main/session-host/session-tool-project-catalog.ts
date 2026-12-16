import type * as SqlClient from 'effect/sql/SqlClient'
import type { LocalSessionProfileScope } from '@shared/types/local-session-profile'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { isChatLifecycleCommand } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import { platformPath } from '../platform/platform-services'

function lifecycleTarget(payload: LocalSessionCommandPayload) {
  if (payload.contract !== 'session-lifecycle-v2') return undefined
  const command = payload.request.command
  if (command.operation !== 'launch' && command.operation !== 'create') return undefined
  return isChatLifecycleCommand(command)
    ? undefined
    : { operation: command.operation, projectPath: command.projectPath }
}

function lifecycleTargetProjectPath(payload: LocalSessionCommandPayload) {
  return lifecycleTarget(payload)?.projectPath
}

/**
 * A launch or create with no project names the caller's own, and a Chat has none (ADR 0076): the
 * Hive tool fills in the Chat folder it works in. Refused with what to do instead, for a Chat's
 * agent and its Workers alike, before any scope or catalog check could word it as a missing project.
 */
export function refuseChatOwnProjectLaunch(
  sql: SqlClient.SqlClient,
  input: { readonly workingDirectory: string; readonly payload: LocalSessionCommandPayload },
) {
  const target = lifecycleTarget(input.payload)
  if (target === undefined || target.projectPath !== input.workingDirectory) return Effect.void
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly chat: number }>`
      SELECT EXISTS (
        SELECT 1 FROM workspace_resources
        WHERE kind = ${'chat-folder'} AND working_path = ${input.workingDirectory}
      ) AS chat
    `
    if (rows[0]?.chat !== 1) return
    return yield* Effect.fail(
      new Error(
        `Session command refused: this Session is a Chat, and a Chat belongs to no project. Name the project to ${target.operation} the Session in with projectPath, its absolute path; list with catalogScope all shows the projects.`,
      ),
    )
  })
}

type SessionLifecyclePayload = Extract<
  LocalSessionCommandPayload,
  { readonly contract: 'session-lifecycle-v2' }
>

function normalizedLifecyclePayload(payload: SessionLifecyclePayload) {
  const command = payload.request.command
  if (command.operation !== 'launch' && command.operation !== 'create') return payload
  if (isChatLifecycleCommand(command)) return payload
  const path = platformPath()
  if (!path.isAbsolute(command.projectPath)) return payload
  const projectPath = path.resolve(command.projectPath)
  if (projectPath === command.projectPath) return payload
  return { ...payload, request: { ...payload.request, command: { ...command, projectPath } } }
}

/**
 * Normalize an absolute launch or create project path (`/p/`, `/p/./x/..` become `/p`), so the
 * catalog check and the command agree on the path the catalog stores. Relative paths are left for
 * the command's own validation to refuse.
 */
export function normalizeLifecycleProjectPath<Payload extends LocalSessionCommandPayload>(
  payload: Payload,
) {
  return payload.contract === 'session-lifecycle-v2' ? normalizedLifecyclePayload(payload) : payload
}

/**
 * A Session agent may launch or create Sessions only in a project OpenWaggle already knows: one
 * with a Session or a Workspace in the catalog. Reaching every project (ADR 0042) means every
 * project in the catalog, not every directory on disk; otherwise a prompt-injected agent could
 * start a Session in `~/Downloads/untrusted-repo` and load its instructions and skills.
 */
export function assertSessionAgentLifecycleProjectKnown(
  sql: SqlClient.SqlClient,
  callerScope: LocalSessionProfileScope,
  payload: LocalSessionCommandPayload,
) {
  // Only a catalog-wide caller can name a project outside its own; a narrower caller is refused by
  // its scope, and checking for it here would tell it which paths are projects.
  if (callerScope.all !== true) return Effect.void
  const projectPath = lifecycleTargetProjectPath(payload)
  if (projectPath === undefined) return Effect.void
  return Effect.gen(function* () {
    const rows = yield* sql<{ readonly known: number }>`
      SELECT EXISTS (SELECT 1 FROM sessions WHERE project_path = ${projectPath})
        OR EXISTS (SELECT 1 FROM workspace_resources WHERE project_path = ${projectPath})
        AS known
    `
    if (rows[0]?.known === 1) return
    return yield* Effect.fail(
      new Error(
        `Session command refused: ${projectPath} is not a project in OpenWaggle. A Session agent can only launch or create Sessions in a project that already has a Session or Workspace in OpenWaggle. Pass its absolute path as list with catalogScope all shows it, or ask the user to start a Session in that project from OpenWaggle first.`,
      ),
    )
  })
}
