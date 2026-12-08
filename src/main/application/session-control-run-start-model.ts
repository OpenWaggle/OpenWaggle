import type { LocalSessionCommandPayload } from '@shared/types/local-session-protocol'
import type { SessionControlMutationResponse } from '@shared/types/session-control'
import type { Settings } from '@shared/types/settings'
import * as Effect from 'effect/Effect'
import { SessionModelChangeRefusedError } from '../errors'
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
 * Refuses a `message` or `start` that names a model the Session's project refuses, before the
 * command is admitted, so the Session keeps its model and starts no Run. The rule is the one the
 * desktop model picker's `sessions:set-model` follows: a Session's model counts as named, so a
 * refused provider fails the request with the provider and a prompt to pick another model
 * (ADR 0071). An unreadable project settings file fails closed, as it does for a new Session.
 */
export function refuseRestrictedRunStartModel(payload: SessionControlPayload, settings: Settings) {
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
