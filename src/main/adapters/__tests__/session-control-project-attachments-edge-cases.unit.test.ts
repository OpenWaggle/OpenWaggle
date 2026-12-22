import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import {
  removeSessionAttachmentsDirectory,
  sessionAttachmentsDirectoryFor,
  stagedAttachmentPathForId,
  stagedAttachmentsRoot,
} from '../../utils/attachment-temp-directory'
import { forgetDeliveredProjectAttachmentCopies } from '../session-control-chat-attachment-copies'
import { sweepStagedAndSessionAttachmentsOnce } from '../session-scratch-sweep-background'
import {
  bindChatFolder,
  cleanupAttachmentFixtures,
  fixture,
  testLayer,
} from './session-control-attachment-test-support'

const OWNER = 'gui:local-user'

afterEach(async () => {
  forgetDeliveredProjectAttachmentCopies('session-b')
  await removeSessionAttachmentsDirectory('session-b')
  await removeSessionAttachmentsDirectory('session-fresh')
  await cleanupAttachmentFixtures()
})

async function chatFixture() {
  const input = await fixture()
  const chatFolder = path.join(input.root, 'chats', '2026-12-04-rent-chat0001')
  await fs.mkdir(chatFolder, { recursive: true })
  return { ...input, chatFolder }
}

function inChat<A, E>(
  input: Awaited<ReturnType<typeof chatFixture>>,
  effect: Effect.Effect<A, E, SessionControlAttachmentService | SqlClient.SqlClient>,
) {
  return Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* bindChatFolder(sql, 'session-a', input.chatFolder)
      return yield* effect
    }).pipe(Effect.provide(testLayer(input.databasePath))),
  )
}

describe('project and Chat staged attachment edge cases', () => {
  // Review finding: startup sweep must not delete fresh staged .bin files or fresh Session folders
  // created concurrently with prepareAttachments / Session creation.
  it('preserves fresh unindexed staged files and Session folders during sweep until past retention', async () => {
    const input = await chatFixture()
    const freshStagedId = `attachment-${'a'.repeat(64)}`
    const freshStagedPath = stagedAttachmentPathForId(freshStagedId)
    await fs.mkdir(stagedAttachmentsRoot(), { recursive: true })
    await fs.writeFile(freshStagedPath, Buffer.from('in-flight-staged'))

    const freshSessionFolder = sessionAttachmentsDirectoryFor('session-fresh')
    await fs.mkdir(freshSessionFolder, { recursive: true })
    await fs.writeFile(path.join(freshSessionFolder, 'fresh.mp4'), 'fresh')

    try {
      await inChat(
        input,
        Effect.gen(function* () {
          yield* sweepStagedAndSessionAttachmentsOnce({ now: Date.now() })
          expect((yield* Effect.promise(() => fs.stat(freshStagedPath))).isFile()).toBe(true)
          expect((yield* Effect.promise(() => fs.stat(freshSessionFolder))).isDirectory()).toBe(
            true,
          )
          yield* sweepStagedAndSessionAttachmentsOnce({ now: Date.now() + 2 * 60 * 60 * 1000 })
        }),
      )

      await expect(fs.stat(freshStagedPath)).rejects.toThrow()
      await expect(fs.stat(freshSessionFolder)).rejects.toThrow()
    } finally {
      await fs.rm(freshStagedPath, { force: true })
    }
  })

  // Review finding: project-Session redelivery across Host restarts must reuse the existing copy
  // instead of writing name (2).ext.
  it('reuses an existing matching copy in a project Session folder after a simulated Host restart', async () => {
    const input = await chatFixture()
    const recording = path.join(input.root, 'restart-demo.mp4')
    await fs.writeFile(recording, Buffer.from('restart-safe-mp4-bytes'))

    const [first, afterRestart] = await inChat(
      input,
      Effect.gen(function* () {
        const service = yield* SessionControlAttachmentService
        const prepared = yield* service.prepare({
          baseDirectory: input.root,
          entries: [{ path: recording }],
          ownerCallerId: OWNER,
          requestId: 'project-restart-redelivery',
        })
        const request = {
          attachmentIds: prepared.map((attachment) => attachment.id),
          sessionId: 'session-b',
          ownerCallerId: OWNER,
        }
        const initial = yield* service.resolve(request)
        // Simulate a Host restart by clearing the in-memory copy cache.
        forgetDeliveredProjectAttachmentCopies('session-b')
        const redelivered = yield* service.resolve(request)
        return [initial, redelivered] as const
      }),
    )

    const sessionFolder = sessionAttachmentsDirectoryFor('session-b')
    expect(first[0]?.copiedPath).toBe(path.join(sessionFolder, 'restart-demo.mp4'))
    expect(afterRestart[0]?.copiedPath).toBe(first[0]?.copiedPath)
    expect(await fs.readdir(sessionFolder)).toEqual(['restart-demo.mp4'])
  })

  // Review finding: legacy 0-byte Chat file rows stored source_base64 = '' with no staged .bin file.
  it('resolves a legacy 0-byte Chat file row cleanly when no staged .bin file exists on disk', async () => {
    const input = await chatFixture()
    const legacyId = `attachment-${'0'.repeat(64)}`
    const missingNonEmptyId = `attachment-${'1'.repeat(64)}`

    const { resolved, missingResult } = await inChat(
      input,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`
          INSERT INTO session_prepared_attachments (
            id, owner_caller_id, preparation_request_id, session_id, kind, origin, name,
            real_path, mime_type, size_bytes, source_base64, extracted_text, created_at,
            bound_at, expires_at
          ) VALUES (
            ${legacyId}, ${OWNER}, ${'legacy-0-byte'}, ${'session-a'},
            ${'file'}, ${'user-file'}, ${'empty.bin'},
            ${path.join(input.root, 'empty.bin')}, ${'application/octet-stream'}, ${0},
            ${''}, ${''}, ${1}, ${1}, ${null}
          )
        `
        yield* sql`
          INSERT INTO session_prepared_attachments (
            id, owner_caller_id, preparation_request_id, session_id, kind, origin, name,
            real_path, mime_type, size_bytes, source_base64, extracted_text, created_at,
            bound_at, expires_at
          ) VALUES (
            ${missingNonEmptyId}, ${OWNER}, ${'missing-staged'}, ${'session-a'},
            ${'file'}, ${'user-file'}, ${'missing.bin'},
            ${path.join(input.root, 'missing.bin')}, ${'application/octet-stream'}, ${12},
            ${''}, ${''}, ${1}, ${1}, ${null}
          )
        `
        const service = yield* SessionControlAttachmentService
        const resolved = yield* service.resolve({
          attachmentIds: [legacyId],
          sessionId: 'session-a',
          ownerCallerId: OWNER,
        })
        const missingResult = yield* Effect.result(
          service.resolve({
            attachmentIds: [missingNonEmptyId],
            sessionId: 'session-a',
            ownerCallerId: OWNER,
          }),
        )
        return { resolved, missingResult }
      }),
    )

    const expectedEmptySha = createHash('sha256').update(Buffer.alloc(0)).digest('hex')
    expect(resolved[0]).toMatchObject({
      id: legacyId,
      kind: 'file',
      sizeBytes: 0,
      contentSha256: expectedEmptySha,
      copiedPath: path.join(input.chatFolder, 'empty.bin'),
    })
    expect((await fs.stat(path.join(input.chatFolder, 'empty.bin'))).size).toBe(0)
    expect(missingResult._tag).toBe('Failure')
  })
})
