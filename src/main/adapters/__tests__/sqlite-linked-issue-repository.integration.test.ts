import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SessionId } from '@shared/types/brand'
import { linkedIssueKey, parseIssueUrl } from '@shared/utils/issue-url'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LinkedIssueRepository } from '../../ports/linked-issue-repository'
import {
  applyMigrations,
  insertSession,
  withMigrationDatabase,
} from '../../services/__tests__/database-migrations.test-harness'
import { ISSUE_LINK_MIGRATION } from '../../services/issue-link-migration'
import { ISSUE_WATCH_MIGRATION } from '../../services/issue-watch-migration'
import { SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID } from '../../services/session-host-schema-identity'
import { SqliteLinkedIssueRepositoryLive } from '../sqlite-linked-issue-repository'
import { copySessionIssueLinks } from '../sqlite-session-issue-link-copy'

let tmpRoot = ''

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ow-linked-issues-'))
})

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true })
})

describe('Migrations 107 and 108 and SqliteLinkedIssueRepository', () => {
  it('supports linking, snapshot updates, dismissal, fork copy, and reverse session lookup', async () => {
    expect(ISSUE_LINK_MIGRATION.id).toBe(107)
    expect(SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID).toBe(108)

    const identity = parseIssueUrl('https://github.com/acme/widgets/issues/42')
    if (!identity) throw new Error('Expected issue identity.')
    const key = linkedIssueKey(identity)

    await withMigrationDatabase(tmpRoot, (sql) =>
      Effect.gen(function* () {
        yield* applyMigrations(sql, ISSUE_WATCH_MIGRATION.id)
        yield* sql.unsafe('PRAGMA foreign_keys = ON')
        yield* insertSession(sql, 'session-1')
        yield* insertSession(sql, 'session-2')

        const repo = yield* LinkedIssueRepository.pipe(
          Effect.provide(SqliteLinkedIssueRepositoryLive),
        )

        const linked = yield* repo.upsert({
          sessionId: SessionId('session-1'),
          identity,
          source: 'person',
          now: 1_000,
          snapshot: { title: 'Initial title', state: 'open', commentCount: 2 },
        })
        expect(linked.status).toBe('linked')
        if (linked.status === 'linked') {
          expect(linked.changed).toBe(true)
          expect(linked.link.snapshot?.title).toBe('Initial title')
        }

        // Copy links on fork/clone from session-1 to session-2.
        yield* copySessionIssueLinks(
          sql,
          { operation: 'fork', sourceSessionId: 'session-1' },
          'session-2',
        )
        const forked = yield* repo.listForSession(SessionId('session-2'))
        expect(forked).toHaveLength(1)
        expect(forked[0]?.key).toBe(key)

        // Reverse lookup finds both sessions linking this issue.
        const linking = yield* repo.sessionsLinking([key])
        expect(linking[key]?.map((entry) => entry.sessionId).sort()).toEqual([
          'session-1',
          'session-2',
        ])

        // Snapshot refresh updates every linked session.
        const refreshed = yield* repo.updateSnapshot({
          key,
          snapshot: {
            title: 'Updated title',
            state: 'closed',
            stateReason: 'completed',
            labels: [{ name: 'bug', color: 'ff0000' }],
            commentCount: 3,
            updatedAt: 3_000,
            readAt: 3_000,
          },
        })
        expect([...refreshed].sort()).toEqual(['session-1', 'session-2'])

        // Dismissing unlinks from session-1 only; session-2 keeps its link.
        const dismissed = yield* repo.dismiss({
          sessionId: SessionId('session-1'),
          key,
          now: 4_000,
        })
        expect(dismissed).toBe(true)
        expect(yield* repo.listForSession(SessionId('session-1'))).toHaveLength(0)
        expect(yield* repo.listForSession(SessionId('session-2'))).toHaveLength(1)
      }),
    )
  })
})
