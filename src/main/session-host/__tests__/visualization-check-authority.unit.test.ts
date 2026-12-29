import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runHiveWakeTest } from '../../adapters/__tests__/sqlite-hive-parent-wake-test-support'
import { visualizationCheckBlockReason } from '../visualization-check-installer'

const SESSION = SessionId('session-parent')

/** The reply's Run, started by `callerId`, as the Host checks it after it settled. */
function authorityFor(
  sql: SqlClient.SqlClient,
  callerId: string,
  options: { readonly archived?: boolean; readonly override?: 'ask-for-approval' } = {},
) {
  return Effect.gen(function* () {
    yield* sql`
      UPDATE session_runs SET status = ${'completed'}, intent_json = ${JSON.stringify({ callerId })}
      WHERE id = ${'run-parent'}
    `
    yield* sql`UPDATE sessions SET archived = ${options.archived ? 1 : 0} WHERE id = ${SESSION}`
    return yield* visualizationCheckBlockReason({
      sessionId: SESSION,
      runId: 'run-parent',
      callerId,
      ...(options.override ? { runAuthorizationOverride: options.override } : {}),
    })
  })
}

describe('Visualization check fix authority', () => {
  let root = ''

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-viz-check-authority-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('lets the person’s Run get its fix, and refuses an archived Session, a missing one or a narrowed Run', async () => {
    const reasons = await runHiveWakeTest(
      root,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const person = yield* authorityFor(sql, 'local-user')
        const archived = yield* authorityFor(sql, 'local-user', { archived: true })
        const narrowed = yield* authorityFor(sql, 'local-user', { override: 'ask-for-approval' })
        const missing = yield* visualizationCheckBlockReason({
          sessionId: SessionId('session-gone'),
          runId: 'run-gone',
          callerId: 'local-user',
        })
        return { person, archived, narrowed, missing }
      }),
    )

    expect(reasons.person).toBeUndefined()
    expect(reasons.archived).toBe('the Session is archived or gone')
    expect(reasons.missing).toBe('the Session is archived or gone')
    expect(reasons.narrowed).toBe(
      'the checked Run ran in a narrower mode than a Follow-up can carry',
    )
  })

  it('refuses a Run an ask-for-approval profile started, and a profile that was revoked', async () => {
    const reasons = await runHiveWakeTest(
      root,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const insertProfile = (id: string, ceiling: string, revokedAt: number | null) => sql`
          INSERT INTO session_client_profiles (
            id, name, credential_verifier, capabilities_json, scope_json, authorization_ceiling,
            revoked_at, created_at, updated_at
          ) VALUES (
            ${id}, ${id}, ${'verifier'},
            ${JSON.stringify(['sessions:discover', 'sessions:read', 'sessions:message'])},
            ${JSON.stringify({ all: true })}, ${ceiling}, ${revokedAt}, ${1}, ${1}
          )
        `
        yield* insertProfile('asker', 'ask-for-approval', null)
        yield* insertProfile('gone', 'yolo', 2)
        return {
          asker: yield* authorityFor(sql, 'profile:asker'),
          revoked: yield* authorityFor(sql, 'profile:gone'),
        }
      }),
    )

    expect(reasons.asker).toBe('the checked Run ran in a narrower mode than a Follow-up can carry')
    expect(reasons.revoked).toBe('profile_revoked')
  })
})
