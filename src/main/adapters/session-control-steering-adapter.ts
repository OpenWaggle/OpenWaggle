import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { createLogger } from '../logger'
import {
  AgentSteeringService,
  type AgentSteeringServiceShape,
} from '../ports/agent-steering-service'
import { createPiAgentSteeringService } from './pi/pi-agent-steering-adapter'
import { loadSteerSenderOrigin } from './session-run-sender'

const logger = createLogger('session-control-steering')

export function createSessionControlSteeringService(
  sql: SqlClient.SqlClient,
  inner: AgentSteeringServiceShape,
) {
  return {
    steer: (input) =>
      Effect.gen(function* () {
        if (!input.senderContext) {
          return yield* inner.steer(input)
        }
        const { senderContext, sender: _fallbackSender, ...rest } = input
        const resolvedSender = yield* loadSteerSenderOrigin(sql, senderContext).pipe(
          Effect.catch((error) => {
            logger.warn('Failed to resolve steer sender provenance; omitting sender metadata', {
              sessionId: senderContext.sessionId,
              callerId: senderContext.callerId,
              error: error instanceof Error ? error.message : String(error),
            })
            return Effect.succeed(undefined)
          }),
        )
        return yield* inner.steer({
          ...rest,
          ...(resolvedSender ? { sender: resolvedSender } : {}),
        })
      }),
    readUndelivered: inner.readUndelivered,
    forgetUndelivered: inner.forgetUndelivered,
  } satisfies AgentSteeringServiceShape
}

/**
 * Steering adapter with full SQL-backed sender provenance (Queen, Worker title, Session title,
 * CLI profile name) matching `loadRunExecutionProfile`.
 */
export const SessionControlSteeringServiceLive = Layer.effect(
  AgentSteeringService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    return AgentSteeringService.of(
      createSessionControlSteeringService(sql, createPiAgentSteeringService()),
    )
  }),
)
