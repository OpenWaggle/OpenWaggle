import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import { classifySqliteError, SqlError } from 'effect/sql/SqlError'
import { describe, expect, it } from 'vitest'
import { deletionRefusalOf } from '../pi-session-deletion-refusal'

const FORK_REFUSAL = 'Session deletion was refused because fork f1 still depends on it.'
const STATE_REFUSAL =
  'Session deletion was refused because related durable state still depends on it.'

function sqliteError(code: string, message: string) {
  return Object.assign(new Error(message), { code })
}

describe("A deletion check's refusal", () => {
  it('is the message of the refusal the check threw', async () => {
    const refusal = await Effect.runPromise(deletionRefusalOf(Exit.die(new Error(FORK_REFUSAL))))

    expect(refusal).toBe(FORK_REFUSAL)
  })

  it('is a foreign key the trial delete broke', async () => {
    const constraint = sqliteError('SQLITE_CONSTRAINT_FOREIGNKEY', 'FOREIGN KEY constraint failed')
    const exit = Exit.die(new Error(STATE_REFUSAL, { cause: { cause: constraint } }))

    expect(await Effect.runPromise(deletionRefusalOf(exit))).toBe(STATE_REFUSAL)
  })

  // Effect 4's SqlError keeps the SQLite error under its reason, one level deeper than Effect 3's.
  it('is a foreign key under the SqlError the trial delete failed with', async () => {
    const constraint = sqliteError('SQLITE_CONSTRAINT_FOREIGNKEY', 'FOREIGN KEY constraint failed')
    const sqlError = new SqlError({
      reason: classifySqliteError(constraint, { operation: 'execute' }),
    })
    const exit = Exit.die(new Error(STATE_REFUSAL, { cause: sqlError }))

    expect(await Effect.runPromise(deletionRefusalOf(exit))).toBe(STATE_REFUSAL)
  })

  it('is nothing when the Session can be deleted', async () => {
    expect(await Effect.runPromise(deletionRefusalOf(Exit.void))).toBeUndefined()
  })

  it.each<[string, Exit.Exit<unknown, unknown>]>([
    ['an interruption', Exit.interrupt()],
    ['a failed query', Exit.fail(sqliteError('SQLITE_BUSY', 'database is locked'))],
    [
      'a trial delete that failed for another reason',
      Exit.die(
        new Error(STATE_REFUSAL, {
          cause: { cause: sqliteError('SQLITE_BUSY', 'database is locked') },
        }),
      ),
    ],
  ])('is no refusal for %s, which goes on as a failure to retry', async (_name, exit) => {
    const checked = await Effect.runPromiseExit(deletionRefusalOf(exit))

    expect(Exit.isFailure(checked)).toBe(true)
  })
})
