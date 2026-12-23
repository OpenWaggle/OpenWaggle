/** Records and a migrated SQLite database for the Parallel Waggle group repository tests. */
import {
  ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  SupportedModelId,
} from '@shared/types/brand'
import * as Effect from 'effect/Effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import type {
  ParallelWaggleGroupRecord,
  ParallelWaggleMemberRecord,
} from '../../ports/parallel-waggle-group-repository'
import { runMigrations } from '../../services/database-migration-runner'
import { APP_MIGRATIONS } from '../../services/database-migrations'
import { withMigrationDatabase } from '../../services/__tests__/database-migrations.test-harness'
import { makeSqliteParallelWaggleGroupRepository } from '../sqlite-parallel-waggle-group-repository'

export const MODEL = SupportedModelId('anthropic/claude-sonnet-5-5')

export function groupRecord(id: string, key = `key-${id}`) {
  const record = {
    id: ParallelWaggleGroupId(id),
    idempotencyKey: key,
    projectPath: '/projects/app',
    title: 'Title',
    promptText: 'Prompt',
    promptAttachmentIds: ['kept-1'],
    baseRef: 'main',
    baseCommit: 'c'.repeat(40),
    workspace: 'separate-worktrees',
    autoFuse: true,
    fusionModel: MODEL,
    fusionThinkingLevel: 'high',
    autoFusionState: 'waiting',
    autoFusionClaimedAt: null,
    autoFusionMemberId: null,
    authorizationCeiling: null,
    authority: null,
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
  } satisfies ParallelWaggleGroupRecord
  return record
}

export function memberRecord(
  id: string,
  groupId: string,
  overrides: Partial<ParallelWaggleMemberRecord> = {},
) {
  const record = {
    id: ParallelWaggleMemberId(id),
    groupId: ParallelWaggleGroupId(groupId),
    sessionId: null,
    commandKey: 'create-1',
    role: 'attempt',
    model: MODEL,
    thinkingLevel: 'low',
    index: 0,
    workspace: 'worktree',
    fusion: null,
    launchPrompt: null,
    launchAttachmentIds: [],
    state: 'preparing',
    membership: 'active',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } satisfies ParallelWaggleMemberRecord
  return record
}

export interface RepositoryTest {
  readonly sql: SqlClient.SqlClient
  readonly repository: ReturnType<typeof makeSqliteParallelWaggleGroupRepository>
}

export const runOnRepository = <A>(
  folder: string,
  body: (input: RepositoryTest) => Effect.Effect<A, unknown, SqlClient.SqlClient>,
) =>
  withMigrationDatabase(folder, (sql) =>
    Effect.gen(function* () {
      yield* runMigrations(APP_MIGRATIONS)
      return yield* body({ sql, repository: makeSqliteParallelWaggleGroupRepository(sql) })
    }),
  )
