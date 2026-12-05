import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import { isNewChatLaunchTarget, type ScheduledTaskTarget } from '@shared/types/scheduled-task'
import { SESSION_CONTROL_CONTRACT_VERSION } from '@shared/types/session-control'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import { LocalSessionCommandAuthorizationError } from '../errors'
import { authorizeLocalSessionCommand } from './local-session-command-authorization'

const PROBE_TEXT = 'Scheduled task authorization probe.'

/**
 * The Session Control request a Scheduled task run sends: a Run start for a Heartbeat, a Session
 * launch for a Launch schedule, which launches a new Chat when it has no project. A task never does more than its creator could do by hand, so
 * creating one is authorized as that request would be (ADR 0057), and each run sends it.
 */
export function scheduledTaskRunPayload(input: {
  readonly target: ScheduledTaskTarget
  readonly requestId: string
  readonly idempotencyKey: string
  readonly text: string
  readonly title?: string
}) {
  const { target } = input
  if (target.kind === 'heartbeat') {
    const extract: Extract<
      LocalSessionCommandPayload,
      { readonly contract: 'session-control-v2' | 'session-lifecycle-v2' }
    > = {
      contract: 'session-control-v2',
      request: {
        contractVersion: SESSION_CONTROL_CONTRACT_VERSION,
        requestId: input.requestId,
        idempotencyKey: input.idempotencyKey,
        command: {
          operation: 'start',
          sessionId: target.sessionId,
          input: { text: input.text, attachmentIds: [] },
        },
      },
    }
    return extract
  }
  const specialization = {
    ...(target.modelId ? { modelId: target.modelId } : {}),
    ...(target.thinkingLevel ? { thinkingLevel: target.thinkingLevel } : {}),
    ...(target.agentDefinitionName ? { agentDefinitionName: target.agentDefinitionName } : {}),
  }
  const extract: Extract<
    LocalSessionCommandPayload,
    { readonly contract: 'session-control-v2' | 'session-lifecycle-v2' }
  > = {
    contract: 'session-lifecycle-v2',
    request: {
      contractVersion: SESSION_LIFECYCLE_CONTRACT_VERSION,
      requestId: input.requestId,
      idempotencyKey: input.idempotencyKey,
      command: {
        operation: 'launch',
        // With no project, each run starts a new Chat in a Chat folder of its own (ADR 0076).
        ...(target.projectPath === null
          ? { chat: {} }
          : {
              projectPath: target.projectPath,
              workspace:
                target.workspace === 'local' ? { mode: 'local' } : { mode: 'new-worktree' },
            }),
        ...(input.title ? { title: input.title } : {}),
        ...(Object.keys(specialization).length > 0 ? { specialization } : {}),
        objective: input.text,
        attachmentIds: [],
      },
    },
  }
  return extract
}

export type ScheduledTaskTargetAuthorization =
  | { readonly authorized: true }
  | {
      readonly authorized: false
      readonly code: 'capability_denied' | 'target_scope_denied' | 'target_not_found'
      readonly message: string
    }

/** A new chat each run acts only for the person (ADR 0076), so say how to schedule it instead. */
const NEW_CHAT_SCOPE_REFUSAL =
  'Only the person, or a Scheduled task acting for them, starts a new chat. This task would act for a client profile or for an agent limited to one project. Name projectPath to launch in a project instead, or ask the person to create the task.'

function refusal(error: unknown) {
  if (error instanceof LocalSessionCommandAuthorizationError) {
    return (
      error.code === 'capability_denied'
        ? {
            authorized: false,
            code: 'capability_denied',
            message: `You cannot do this by hand${error.missing ? ` (needs ${error.missing.join(', ')})` : ''}, so a Scheduled task cannot do it for you.`,
          }
        : {
            authorized: false,
            code: 'target_scope_denied',
            message: 'That Session or project is outside what you may reach.',
          }
    ) satisfies ScheduledTaskTargetAuthorization
  }
  return {
    authorized: false,
    code: 'target_not_found',
    message: 'That Session or project was not found.',
  } satisfies ScheduledTaskTargetAuthorization
}

/** Whether `caller` could send this task's run request by hand, checked without sending it. */
export function authorizeScheduledTaskTarget(
  caller: LocalSessionCallerIdentity,
  target: ScheduledTaskTarget,
) {
  const payload = scheduledTaskRunPayload({
    target,
    requestId: 'scheduled-task-authorization',
    idempotencyKey: 'scheduled-task-authorization',
    text: PROBE_TEXT,
  })
  return authorizeLocalSessionCommand({ caller, payload }).pipe(
    Effect.as<ScheduledTaskTargetAuthorization>({ authorized: true }),
    Effect.catch((error) => {
      const refused = refusal(error)
      return Effect.succeed(
        refused.code === 'target_scope_denied' && isNewChatLaunchTarget(target)
          ? { ...refused, message: NEW_CHAT_SCOPE_REFUSAL }
          : refused,
      )
    }),
  )
}
