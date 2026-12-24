/** The Sessions doubles of Ask other models: what the source Session reads as, and the forks. */
import { SessionId } from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type { ParallelWaggleAskSource } from '../../../domain/parallel-waggle/parallel-waggle-ask-source'
import type {
  ParallelWaggleForkInput,
  ParallelWaggleSessionsShape,
} from '../../../ports/parallel-waggle-sessions'
import { insertSession } from '../../../services/__tests__/database-migrations.test-harness'
import type { World } from './parallel-waggle.test-support'

/** What the Ask other models doubles read and record. */
export class AskState {
  /** What Ask other models reads about each source Session; a Session absent from it does not exist. */
  sources = new Map<string, ParallelWaggleAskSource>()
  forks: ParallelWaggleForkInput[] = []
  /** Forks that refuse, by the order they are asked in (1 is the first). */
  refuseForkAt: number | null = null
  /** How long each fork takes, so two asks on one Session overlap. */
  forkDelayMs = 0
}

export function makeAskDoubles(world: World, sql: SqlClient.SqlClient) {
  const doubles: Pick<ParallelWaggleSessionsShape, 'askSource' | 'forkBefore'> = {
    askSource: ({ sessionId, messageNodeId }) =>
      Effect.sync(() => {
        const source = world.ask.sources.get(sessionId)
        if (source === undefined) return null
        return messageNodeId !== undefined && source.message?.nodeId !== messageNodeId
          ? { ...source, message: null, messageMissing: true }
          : source
      }),
    forkBefore: (input) =>
      Effect.gen(function* () {
        world.ask.forks.push(input)
        if (world.ask.forkDelayMs > 0) yield* Effect.sleep(world.ask.forkDelayMs)
        if (world.ask.refuseForkAt === world.ask.forks.length) {
          return { status: 'refused', message: 'The fork was refused.' } as const
        }
        world.sessionCounter += 1
        const sessionId = `session-${String(world.sessionCounter)}`
        yield* insertSession(sql, sessionId).pipe(Effect.orDie)
        return { status: 'forked', sessionId: SessionId(sessionId) } as const
      }),
  }
  return doubles
}
