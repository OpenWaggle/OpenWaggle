import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import type { SessionControlMutationResponse } from '@shared/types/session-control'
import type { Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { SessionModelChangeRefusedError } from '../errors'
import { ProviderService } from '../ports/provider-service'
import { SessionAuthorizationTargetRepository } from '../ports/session-authorization-target-repository'
import { publishSessionHostEvent } from '../session-host/session-host-events'
import { sessionModelSwitchRefusal } from './project-provider-restriction'

type SessionControlPayload = Extract<
  LocalSessionCommandPayload,
  { readonly contract: 'session-control-v2' }
>

/** The model a `message` or `start` asks the Session to switch to, if it names one. */
export function requestedRunStartModel(payload: SessionControlPayload) {
  const command = payload.request.command
  if (command.operation !== 'message' && command.operation !== 'start') return undefined
  return command.input.modelId
}

/**
 * Refuses a `message` or `start` that names a model the Session cannot switch to, before the
 * command is admitted, so the Session keeps its model and starts no Run:
 * - a model its project's catalog does not list (`model_not_found`), which the desktop picker
 *   never offers. A Run on it would quietly continue on the model that answered last, the model
 *   the caller wanted to leave.
 * - a model its project's provider restrictions refuse (`model_provider_restricted`), the rule the
 *   picker's `sessions:set-model` follows: a Session's model counts as named, so a refused
 *   provider fails the request with the provider and a prompt to pick another model (ADR 0071).
 *   An unreadable project settings file fails closed, as it does for a new Session.
 */
export function refuseUnusableRunStartModel(payload: SessionControlPayload, settings: Settings) {
  return Effect.gen(function* () {
    const model = requestedRunStartModel(payload)
    if (model === undefined) return
    const target = yield* (yield* SessionAuthorizationTargetRepository).resolve(
      payload.request.command.sessionId,
    )
    const refusal = yield* sessionModelSwitchRefusal({
      model,
      projectPath: target.projectPath,
      settings,
    })
    if (refusal !== null) {
      return yield* Effect.fail(
        new SessionModelChangeRefusedError({ code: 'model_provider_restricted', message: refusal }),
      )
    }
    if (!(yield* (yield* ProviderService).isKnownModel(model, target.projectPath))) {
      return yield* Effect.fail(
        new SessionModelChangeRefusedError({
          code: 'model_not_found',
          message: `Model ${JSON.stringify(model)} is not in this project's model list. Pass a provider/model reference the project lists; the Session keeps its model.`,
        }),
      )
    }
  })
}

/**
 * A Run that started on a model or thinking level its command set changed the Session's settings
 * in the same transaction, so every window showing the Session reads it again, as after a desktop
 * pick (`sessions:set-model`).
 */
export function publishRunStartModelChange(
  payload: SessionControlPayload,
  response: SessionControlMutationResponse,
) {
  const command = payload.request.command
  if (command.operation !== 'message' && command.operation !== 'start') return
  if (command.input.modelId === undefined && command.input.thinkingLevel === undefined) return
  if (response.replayed || response.outcome.effect !== 'started-run') return
  publishSessionHostEvent({
    kind: 'session-list-changed',
    sessionId: response.outcome.sessionId,
    change: 'updated',
  })
}
