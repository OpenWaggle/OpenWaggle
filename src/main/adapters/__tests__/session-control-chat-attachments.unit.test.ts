import fs from 'node:fs/promises'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { ATTACHMENT } from '@shared/constants/resource-limits'
import * as Effect from 'effect/Effect'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import {
  bindChatFolder,
  cleanupAttachmentFixtures,
  fixture,
  testLayer,
} from './session-control-attachment-test-support'

afterEach(cleanupAttachmentFixtures)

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

describe('attachments delivered to a Chat', () => {
  it('copies each one into the Chat folder and says where, leaving the original alone', async () => {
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
    expect(resolved[0]?.chatFolderCopyPath).toBe(copyPath)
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

    const copyPath = resolved[0]?.chatFolderCopyPath ?? ''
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

    expect(resolved[0]?.chatFolderCopyPath).toBe(path.join(input.chatFolder, 'evidence (3).txt'))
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

    expect(again[0]?.chatFolderCopyPath).toBe(first[0]?.chatFolderCopyPath)
    expect(await fs.readdir(input.chatFolder)).toEqual(['evidence.txt'])
  })

  it('takes a file of a type the reader refuses only for a Chat, as a copy the agent opens', async () => {
    const input = await chatFixture()
    const workbook = path.join(input.root, 'budget.xlsx')
    await fs.writeFile(workbook, Buffer.from([0x50, 0x4b, 0x03, 0x04]))
    const { forProject, forChat } = await inChat(
      input,
      Effect.gen(function* () {
        const forProject = yield* Effect.result(
          prepareAndResolve({
            root: input.root,
            paths: [workbook],
            sessionId: 'session-a',
            requestId: 'workbook-in-project',
          }),
        )
        const forChat = yield* prepareAndResolve({
          root: input.root,
          paths: [workbook],
          sessionId: 'session-a',
          requestId: 'workbook-in-chat',
          forChat: true,
        })
        return { forProject, forChat }
      }),
    )

    expect(forProject._tag === 'Failure' && forProject.failure.message).toBe(
      'Unsupported attachment type: budget.xlsx. Supported: text files, images (PNG, JPEG, WebP, GIF, HEIC, HEIF), and PDFs.',
    )
    expect(forChat[0]).toMatchObject({
      kind: 'file',
      name: 'budget.xlsx',
      mimeType: 'application/octet-stream',
      extractedText: '',
      source: null,
      chatFolderCopyPath: path.join(input.chatFolder, 'budget.xlsx'),
    })
    expect(await fs.readFile(path.join(input.chatFolder, 'budget.xlsx'))).toEqual(
      await fs.readFile(workbook),
    )
  })

  it('refuses to deliver a copy-only file to a Session in a project', async () => {
    const input = await chatFixture()
    const workbook = path.join(input.root, 'budget.xlsx')
    await fs.writeFile(workbook, 'cells')
    const result = await inChat(
      input,
      Effect.result(
        prepareAndResolve({
          root: input.root,
          paths: [workbook],
          sessionId: 'session-b',
          requestId: 'workbook-sent-to-project',
          forChat: true,
        }),
      ),
    )

    expect(result._tag === 'Failure' && result.failure.message).toBe(
      'OpenWaggle cannot read budget.xlsx; only a chat accepts it.',
    )
  })

  it('holds a copy-only file to the limit of a document the reader understands', async () => {
    const input = await chatFixture()
    const archive = path.join(input.root, 'photos.zip')
    await fs.writeFile(archive, Buffer.alloc(ATTACHMENT.MAX_SIZE_BYTES + 1))
    const result = await inChat(
      input,
      Effect.result(
        prepareAndResolve({
          root: input.root,
          paths: [archive],
          sessionId: 'session-a',
          requestId: 'archive-too-big',
          forChat: true,
        }),
      ),
    )

    expect(result._tag === 'Failure' && result.failure.message).toBe(
      'Attachment exceeds 8 MB: photos.zip',
    )
  })

  it('copies nothing for a Session in a project', async () => {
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

    expect(resolved[0]).not.toHaveProperty('chatFolderCopyPath')
    expect(await fs.readdir(input.chatFolder)).toEqual([])
  })
})
