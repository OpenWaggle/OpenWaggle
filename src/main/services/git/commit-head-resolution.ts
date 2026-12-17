import * as Effect from 'effect/Effect'
import * as Schedule from 'effect/Schedule'
import { runGit } from './shared'

const COMMIT_HASH_RESOLUTION_ATTEMPTS = 3
const COMMIT_HASH_RETRY_DELAY_MS = 20
const FULL_COMMIT_HASH_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu

/** Resolve the commit Git just created without ever asking the caller to repeat the commit. */
export function resolveCommittedHead(projectPath: string) {
  const readHead = Effect.promise(() => runGit(projectPath, ['rev-parse', 'HEAD'])).pipe(
    Effect.flatMap((hashResult) => {
      const candidate = hashResult.code === 0 ? hashResult.stdout.trim() : ''
      return FULL_COMMIT_HASH_PATTERN.test(candidate)
        ? Effect.succeed(candidate)
        : Effect.fail('no full commit hash' as const)
    }),
  )
  return Effect.runPromise(
    readHead.pipe(
      Effect.retry({
        times: COMMIT_HASH_RESOLUTION_ATTEMPTS - 1,
        schedule: Schedule.spaced(COMMIT_HASH_RETRY_DELAY_MS),
      }),
      Effect.orElseSucceed(() => null),
    ),
  )
}
