import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import {
  buildSessionsToolOrganizationPayload,
  isSessionsToolOrganization,
} from './sessions-tool-organization-payload'
import type { SessionsToolSource } from './sessions-tool-payload'
import type { SessionsToolParameters } from './sessions-tool-parameters'

type WorktreeInput = Extract<
  SessionsToolParameters,
  { action: 'worktrees_list' | 'worktree_remove' | 'worktree_recreate' }
>

function isSessionsToolWorktreeAction(input: SessionsToolParameters): input is WorktreeInput {
  return (
    input.action === 'worktrees_list' ||
    input.action === 'worktree_remove' ||
    input.action === 'worktree_recreate'
  )
}

/** The project named, or the caller's current project, which the Host maps its folder to. */
function projectOf(
  input: Extract<WorktreeInput, { action: 'worktrees_list' | 'worktree_remove' }>,
  source: SessionsToolSource,
) {
  if (input.projectPath !== undefined) return { projectPath: input.projectPath }
  return { workingPath: source.workingDirectory ?? source.projectPath ?? process.cwd() }
}

function buildSessionsToolWorktreePayload(input: WorktreeInput, source: SessionsToolSource) {
  if (input.action === 'worktrees_list') {
    const payload: LocalSessionCommandPayload = {
      contract: 'session-query-v2',
      request: {
        contractVersion: SESSION_QUERY_CONTRACT_VERSION,
        requestId: globalThis.crypto.randomUUID(),
        query: { operation: 'worktrees-list', ...projectOf(input, source) },
      },
    }
    return payload
  }
  const payload: LocalSessionCommandPayload = {
    contract: 'session-control-v2',
    request: {
      contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
      requestId: globalThis.crypto.randomUUID(),
      idempotencyKey: globalThis.crypto.randomUUID(),
      command:
        input.action === 'worktree_remove'
          ? { operation: 'worktree-remove', path: input.path, ...projectOf(input, source) }
          : { operation: 'worktree-recreate', sessionId: input.sessionId },
    },
  }
  return payload
}

/** The actions that organize Sessions and their worktrees; undefined for any other action. */
export function sessionsToolOrganizePayload(
  input: SessionsToolParameters,
  source: SessionsToolSource,
) {
  if (isSessionsToolOrganization(input)) return buildSessionsToolOrganizationPayload(input)
  if (isSessionsToolWorktreeAction(input)) return buildSessionsToolWorktreePayload(input, source)
  return undefined
}
