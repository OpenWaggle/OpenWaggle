import { Type } from 'typebox'
import { sessionsToolProjectPath } from './sessions-tool-catalog-parameters'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { SESSION_QUERY_CONTRACT_VERSION } from '@shared/types/session-query'
import {
  buildSessionsToolOrganizationPayload,
  isSessionsToolOrganization,
} from './sessions-tool-organization-payload'
import type { SessionsToolSource } from './sessions-tool-payload'
import type { SessionsToolParameters } from './sessions-tool-parameters'

/**
 * Session worktrees through the Session Host's own checks (ADR 0053): listing, removing only one
 * Settings > Worktrees finds Safe to remove, and recreating a Session's missing worktree.
 */
export const sessionsToolWorktreeParameters = [
  Type.Object({
    action: Type.Literal('worktrees_list'),
    projectPath: sessionsToolProjectPath,
  }),
  Type.Object({
    action: Type.Literal('worktree_remove'),
    path: Type.String({ minLength: 1, description: 'Absolute path of the worktree to remove.' }),
    projectPath: sessionsToolProjectPath,
  }),
  Type.Object({
    action: Type.Literal('worktree_recreate'),
    sessionId: Type.String(),
  }),
] as const

/** Two items join without a list comma. */
const PAIR_LENGTH = 2
const WORKTREE_ACTIONS = ['worktrees_list', 'worktree_remove', 'worktree_recreate'] as const

function listed(actions: readonly string[]) {
  if (actions.length <= PAIR_LENGTH) return actions.join(' and ')
  return `${actions.slice(0, -1).join(', ')}, and ${actions.at(-1)}`
}

/**
 * Session worktrees go through the Session Host's checks: a raw `git worktree remove` once
 * deleted the worktree of a live Queen. Names only the worktree actions the grant permits.
 */
export function sessionsToolWorktreeGuideline(permits: (action: string) => boolean) {
  const actions = WORKTREE_ACTIONS.filter(permits)
  if (actions.length === 0) return undefined
  return [
    `For Session worktrees use ${listed(actions)}, never git worktree remove, git worktree prune or rm: those skip the Session Host's checks that no Session needs the worktree.`,
    permits('worktree_remove')
      ? 'worktree_remove removes only a worktree worktrees_list shows as safe, never with force; otherwise it names why it kept it.'
      : '',
    permits('worktree_recreate')
      ? "worktree_recreate makes a Session's missing worktree again on its own branch, and refuses, changing nothing, when anything is at its path."
      : '',
  ]
    .filter(Boolean)
    .join(' ')
}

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
