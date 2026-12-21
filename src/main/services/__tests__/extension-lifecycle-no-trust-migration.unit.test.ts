import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runMigrations } from '../database-migration-runner'
import { APP_MIGRATIONS } from '../database-migrations'
import { EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION } from '../extension-lifecycle-no-trust-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../session-host-schema-identity'
import { withMigrationDatabase } from './database-migrations.test-harness'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-extension-no-trust-migration-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

// What each row becomes is in sqlite-extension-lifecycle-repository-legacy-rows.unit.test.ts.
describe('extension lifecycle no-Trust migration (ADR 0096)', () => {
  it('is migration 99, within the range this binary supports', () => {
    expect(EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION.id).toBe(99)
    expect(APP_MIGRATIONS).toContain(EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION)
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBeGreaterThanOrEqual(
      EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION.id,
    )
  })

  it('records itself without failing on a database that has no extension lifecycle table', async () => {
    const recorded = await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* runMigrations([EXTENSION_LIFECYCLE_NO_TRUST_MIGRATION])
        return yield* sql<{ readonly id: number; readonly name: string }>`
          SELECT id, name FROM _migrations
        `
      }),
    )

    expect(recorded).toEqual([{ id: 99, name: 'extension-lifecycle-no-trust' }])
  })
})
