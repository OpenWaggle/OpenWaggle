import fs from 'node:fs/promises'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import {
  removeSessionAttachmentsDirectory,
  sessionAttachmentsDirectoryFor,
  stagedAttachmentPathForId,
} from '../../utils/attachment-temp-directory'
import { sweepStagedAndSessionAttachmentsOnce } from '../session-scratch-sweep-background'
import {
  bindChatFolder,
  cleanupAttachmentFixtures,
  fixture,
  testLayer,
} from './session-control-attachment-test-support'

afterEach(async () => {
  await removeSessionAttachmentsDirectory('session-b')
  await removeSessionAttachmentsDirectory('session-deleted')
  await cleanupAttachmentFixtures()
})

const OWNER = 'gui:local-user'

/** A Chat (`session-a`, in a folder of its own) and a Session in a project (`session-b`). */
async function chatFixture() {
  const input = await fixture()
  const chatFolder = path.join(input.root, 'chats', '2026-12-04-rent-chat0001')
  await fs.mkdir(chatFolder, { recursive: true })
  return { ...input, chatFolder }
}

function prepareAndResolve(input: {
  readonly root: string
  readonly paths: readonly string[]
  readonly sessionId: string
  readonly requestId: string
  readonly forChat?: true
}) {
  return Effect.gen(function* () {
    const service = yield* SessionControlAttachmentService
    const prepared = yield* service.prepare({
      baseDirectory: input.root,
      entries: input.paths.map((filePath) => ({ path: filePath })),
      ownerCallerId: OWNER,
      requestId: input.requestId,
      ...(input.forChat ? { forChat: true } : {}),
    })
    return yield* service.resolve({
      attachmentIds: prepared.map((attachment) => attachment.id),
      sessionId: input.sessionId,
      ownerCallerId: OWNER,
    })
  })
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

describe('attachments delivered to Chats and project Sessions', () => {
  it('copies each attachment into the Chat folder and says where, leaving the original alone', async () => {
    const input = await chatFixture()
    const resolved = await inChat(
      input,
      prepareAndResolve({
        root: input.root,
        paths: [input.source],
        sessionId: 'session-a',
        requestId: 'chat-copy',
      }),
    )

    const copyPath = path.join(input.chatFolder, 'evidence.txt')
    expect(resolved[0]?.copiedPath).toBe(copyPath)
    expect(await fs.readFile(copyPath, 'utf8')).toBe('immutable evidence')
    expect(await fs.readFile(input.source, 'utf8')).toBe('immutable evidence')
  })

  // Review of PR #580: a private original (0600) became a copy other local users could read.
  it('makes each copy readable by its owner alone, as a private original is', async () => {
    const input = await chatFixture()
    await fs.chmod(input.source, 0o600)
    const resolved = await inChat(
      input,
      prepareAndResolve({
        root: input.root,
        paths: [input.source],
        sessionId: 'session-a',
        requestId: 'chat-private-copy',
      }),
    )

    const copyPath = resolved[0]?.copiedPath ?? ''
    expect((await fs.stat(copyPath)).mode & 0o777).toBe(0o600)
  })

  it('never overwrites a file in the Chat folder, taking the next numbered name instead', async () => {
    const input = await chatFixture()
    await fs.writeFile(path.join(input.chatFolder, 'evidence.txt'), 'the agent notes')
    await fs.writeFile(path.join(input.chatFolder, 'evidence (2).txt'), 'an older copy')
    const resolved = await inChat(
      input,
      prepareAndResolve({
        root: input.root,
        paths: [input.source],
        sessionId: 'session-a',
        requestId: 'chat-numbered',
      }),
    )

    expect(resolved[0]?.copiedPath).toBe(path.join(input.chatFolder, 'evidence (3).txt'))
    expect(await fs.readFile(path.join(input.chatFolder, 'evidence.txt'), 'utf8')).toBe(
      'the agent notes',
    )
    expect(await fs.readFile(path.join(input.chatFolder, 'evidence (2).txt'), 'utf8')).toBe(
      'an older copy',
    )
  })

  it('delivers an attachment again with the copy it already made', async () => {
    const input = await chatFixture()
    const [first, again] = await inChat(
      input,
      Effect.gen(function* () {
        const service = yield* SessionControlAttachmentService
        const prepared = yield* service.prepare({
          baseDirectory: input.root,
          entries: [{ path: input.source }],
          ownerCallerId: OWNER,
          requestId: 'chat-redelivered',
        })
        const request = {
          attachmentIds: prepared.map((attachment) => attachment.id),
          sessionId: 'session-a',
          ownerCallerId: OWNER,
        }
        return [yield* service.resolve(request), yield* service.resolve(request)] as const
      }),
    )

    expect(again[0]?.copiedPath).toBe(first[0]?.copiedPath)
    expect(await fs.readdir(input.chatFolder)).toEqual(['evidence.txt'])
  })

  // Issue #688: project Sessions accept screen recordings and arbitrary binary files on disk.
  it('accepts video and binary files in project Sessions, staging on disk and copying into userData/session-attachments/<sessionId>/', async () => {
    const input = await chatFixture()
    const recording = path.join(input.root, 'screen-recording.mp4')
    const workbook = path.join(input.root, 'budget.xlsx')
    const recordingBytes = Buffer.from('mp4-recording-bytes')
    const workbookBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04])
    await fs.writeFile(recording, recordingBytes)
    await fs.writeFile(workbook, workbookBytes)

    const { resolved, storedBase64 } = await inChat(
      input,
      Effect.gen(function* () {
        const resolved = yield* prepareAndResolve({
          root: input.root,
          paths: [recording, workbook],
          sessionId: 'session-b',
          requestId: 'project-copy-only',
        })
        const sql = yield* SqlClient.SqlClient
        const rows = yield* sql<{ readonly id: string; readonly source_base64: string }>`
          SELECT id, source_base64 FROM session_prepared_attachments
          WHERE id IN ${sql.in(resolved.map((item) => item.id))}
        `
        return { resolved, storedBase64: rows.map((row) => row.source_base64) }
      }),
    )

    // Disk-backed: SQLite never stores large base64 strings for copy-only files.
    expect(storedBase64).toEqual(['', ''])

    const sessionFolder = sessionAttachmentsDirectoryFor('session-b')
    expect(resolved[0]).toMatchObject({
      kind: 'file',
      name: 'screen-recording.mp4',
      mimeType: 'video/mp4',
      extractedText: '',
      source: null,
      copiedPath: path.join(sessionFolder, 'screen-recording.mp4'),
    })
    expect(resolved[1]).toMatchObject({
      kind: 'file',
      name: 'budget.xlsx',
      mimeType: 'application/octet-stream',
      extractedText: '',
      source: null,
      copiedPath: path.join(sessionFolder, 'budget.xlsx'),
    })
    expect(await fs.readFile(path.join(sessionFolder, 'screen-recording.mp4'))).toEqual(
      recordingBytes,
    )
    expect(await fs.readFile(path.join(sessionFolder, 'budget.xlsx'))).toEqual(workbookBytes)
    // Original files and Chat folder are untouched.
    expect(await fs.readFile(recording)).toEqual(recordingBytes)
    expect(await fs.readdir(input.chatFolder)).toEqual([])
  })

  it('auto-numbers collisions in project Session attachment folders and removes them on cleanup', async () => {
    const input = await chatFixture()
    const recording = path.join(input.root, 'demo.mov')
    await fs.writeFile(recording, Buffer.from('quicktime-bytes'))
    const sessionFolder = sessionAttachmentsDirectoryFor('session-b')
    await fs.mkdir(sessionFolder, { recursive: true })
    await fs.writeFile(path.join(sessionFolder, 'demo.mov'), 'earlier file')

    const resolved = await inChat(
      input,
      prepareAndResolve({
        root: input.root,
        paths: [recording],
        sessionId: 'session-b',
        requestId: 'project-numbered',
      }),
    )

    expect(resolved[0]).toMatchObject({
      kind: 'file',
      mimeType: 'video/quicktime',
      copiedPath: path.join(sessionFolder, 'demo (2).mov'),
    })

    await removeSessionAttachmentsDirectory('session-b')
    await expect(fs.stat(sessionFolder)).rejects.toThrow()
  })

  it('streams large copy-only files over 8 MB without counting them against the 20 MB document total', async () => {
    const input = await chatFixture()
    const bigVideo = path.join(input.root, 'long-recording.webm')
    const tenMiB = 10 * 1024 * 1024
    await fs.writeFile(bigVideo, Buffer.alloc(tenMiB, 0x42))

    const resolved = await inChat(
      input,
      prepareAndResolve({
        root: input.root,
        paths: [bigVideo],
        sessionId: 'session-b',
        requestId: 'large-video',
      }),
    )

    expect(resolved[0]).toMatchObject({
      kind: 'file',
      mimeType: 'video/webm',
      sizeBytes: tenMiB,
    })
    expect((await fs.stat(resolved[0]?.copiedPath ?? '')).size).toBe(tenMiB)
  })

  it('removes disk-backed staged files on discard and sweeps orphaned Session attachment folders', async () => {
    const input = await chatFixture()
    const clip = path.join(input.root, 'clip.mkv')
    await fs.writeFile(clip, Buffer.from('mkv-bytes'))

    const orphanFolder = sessionAttachmentsDirectoryFor('session-deleted')
    await fs.mkdir(orphanFolder, { recursive: true })
    await fs.writeFile(path.join(orphanFolder, 'orphan.mp4'), 'orphan')
    const twoHoursFutureMs = Date.now() + 2 * 60 * 60 * 1000

    const preparedId = await inChat(
      input,
      Effect.gen(function* () {
        const service = yield* SessionControlAttachmentService
        const [prepared] = yield* service.prepare({
          baseDirectory: input.root,
          entries: [{ path: clip }],
          ownerCallerId: OWNER,
          requestId: 'discard-staged',
        })
        if (!prepared) throw new Error('Expected prepared clip.')
        const stagedPath = stagedAttachmentPathForId(prepared.id)
        expect((yield* Effect.promise(() => fs.stat(stagedPath))).isFile()).toBe(true)
        yield* service.discardUnbound({
          attachmentIds: [prepared.id],
          ownerCallerId: OWNER,
        })
        yield* sweepStagedAndSessionAttachmentsOnce({ now: twoHoursFutureMs })
        return prepared.id
      }),
    )

    await expect(fs.stat(stagedAttachmentPathForId(preparedId))).rejects.toThrow()
    await expect(fs.stat(orphanFolder)).rejects.toThrow()
  })

  it('copies nothing for text attachments in a project Session', async () => {
    const input = await chatFixture()
    const resolved = await inChat(
      input,
      prepareAndResolve({
        root: input.root,
        paths: [input.source],
        sessionId: 'session-b',
        requestId: 'project-unchanged',
      }),
    )

    expect(resolved[0]).not.toHaveProperty('copiedPath')
    expect(await fs.readdir(input.chatFolder)).toEqual([])
  })

  it('keeps the 256 MB cap constant on copy-only file attachments', () => {
    expect(ATTACHMENT.MAX_FILE_SIZE_BYTES).toBe(256 * 1024 * 1024)
  })
})
