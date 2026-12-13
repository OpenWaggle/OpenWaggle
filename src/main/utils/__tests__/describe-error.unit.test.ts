import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import * as Cause from 'effect/Cause'
import { describeError, isInterruptedRunRejection, prettyCause } from '../describe-error'

class RepositoryError extends Data.TaggedError('SessionProjectionRepositoryError')<{
  readonly operation: string
  readonly cause?: unknown
}> {}

describe('describeError', () => {
  it('keeps a plain error message', () => {
    expect(describeError(new Error('disk full'))).toBe('Error: disk full')
  })

  it('names a tagged error with an empty message by its tag and operation', () => {
    expect(describeError(new RepositoryError({ operation: 'persistSessionSnapshot' }))).toBe(
      'SessionProjectionRepositoryError (persistSessionSnapshot)',
    )
  })

  it('follows the cause chain, including through an Effect FiberFailure', () => {
    const sqlite = Object.assign(new Error('CHECK constraint failed: token_count >= 0'), {
      name: 'SqliteError',
      code: 'SQLITE_CONSTRAINT_CHECK',
    })
    const sqlFailure = Object.assign(new Error('Failed to execute statement'), {
      name: 'SqlError',
      cause: sqlite,
    })
    let fiberFailure: unknown
    try {
      Effect.runSync(Effect.fail(sqlFailure))
    } catch (error) {
      fiberFailure = error
    }
    const wrapped = new RepositoryError({
      operation: 'persistSessionSnapshot',
      cause: fiberFailure,
    })

    expect(describeError(wrapped)).toBe(
      [
        'SessionProjectionRepositoryError (persistSessionSnapshot)',
        'SqlError: Failed to execute statement',
        'SqliteError: SQLITE_CONSTRAINT_CHECK: CHECK constraint failed: token_count >= 0',
      ].join(' <- '),
    )
  })

  it('describes non-error values', () => {
    expect(describeError('boom')).toBe('boom')
    expect(describeError(undefined)).toBe('undefined')
  })

  // Regression for the no-base-to-string fix: these described themselves as [object Object].
  it('names an object with no tag, message or code by its class', () => {
    class HostRefusal {
      readonly reason = 'busy'
    }
    expect(describeError({ token: 'secret' })).toBe('Object')
    expect(describeError(new Error('outer', { cause: new HostRefusal() }))).toBe(
      'Error: outer <- HostRefusal',
    )
  })
})

describe('an interrupted Effect run', () => {
  it('is told apart from a failed one by the error runPromise rejects with', async () => {
    const interrupted = await Effect.runPromise(Effect.interrupt).catch((error: unknown) => error)
    const failed = await Effect.runPromise(Effect.fail(new Error('boom'))).catch(
      (error: unknown) => error,
    )
    expect(isInterruptedRunRejection(interrupted)).toBe(true)
    expect(isInterruptedRunRejection(failed)).toBe(false)
    expect(isInterruptedRunRejection(new Error('All fibers interrupted without error.'))).toBe(
      false,
    )
  })

  it('reads as one line, as it did in Effect 3', () => {
    expect(prettyCause(Cause.interrupt())).toBe('All fibers interrupted without errors.')
    expect(prettyCause(Cause.fail(new Error('boom')))).toMatch(/^Error: boom\n/u)
  })
})
