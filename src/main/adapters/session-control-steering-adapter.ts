import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { AgentSteeringService } from '../ports/agent-steering-service'
import { createPiAgentSteeringService } from './pi/pi-agent-steering-adapter'
import { loadSteerSenderOrigin } from './session-run-sender'

/**
 * Steering adapter with full SQL-backed sender provenance (Queen, Worker title, Session title,
 * CLI profile name) matching `loadRunExecutionProfile`.
 */
export const SessionControlSteeringServiceLive = Layer.effect(
  AgentSteeringService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const piSteering = createPiAgentSteeringService()
    return AgentSteeringService.of({
      steer: (input) =>
        Effect.gen(function* () {
          if (!input.senderContext) {
            return yield* piSteering.steer(input)
          }
          const resolvedSender = yield* loadSteerSenderOrigin(sql, input.senderContext).pipe(
            Effect.catch(() => Effect.succeed(input.sender)),
          )
          const { senderContext: _senderContext, ...rest } = input
          return yield* piSteering.steer({
            ...rest,
            ...(resolvedSender ? { sender: resolvedSender } : {}),
          })
        }),
      readUndelivered: piSteering.readUndelivered,
      forgetUndelivered: piSteering.forgetUndelivered,
    })
  }),
)
