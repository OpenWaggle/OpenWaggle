import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import { toHostUiJsonValue } from '@shared/host-ui-json'
import { decodeUnknownExactOrThrow } from '@shared/schema'
import { preparedAttachmentSchema } from '@shared/schemas/validation'
import type { PreparedAttachment } from '@shared/types/agent'
import { HOST_UI_CONTRACT_VERSION, type HostBackedGuiChannel } from '@shared/types/host-ui-protocol'
import { LOCAL_SESSION_MACHINE_WORK_REVISION } from '@shared/types/local-session-protocol-revisions'
import { fromAny } from '@total-typescript/shoehorn'
import { Effect, Layer, ManagedRuntime } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sessionControlAttachmentServiceLayer } from '../../adapters/session-control-attachment-service'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import { runAppDatabaseMigrations } from '../../services/database-service'
import * as SqliteClient from '../../services/sqlite-client'
import { resetImageUploadsForTests } from '../../utils/attachment-image-upload'
import { resetPreparedAttachmentRegistryForTests } from '../../utils/attachment-registry'
import { dispatchHostUiRequest } from '../host-ui-request-dispatcher'

/**
 * The Session Host's attachment quota through the real Host UI dispatcher and the real attachment
 * service (ADR 0079): a chip the person removed, an attachment sent with a message and one left
 * unsent for 24 hours stop counting, as the refusal tells the person, and a pasted image the quota
 * cannot take is refused before its first part.
 */

const userData = vi.hoisted(() => ({ path: '/unused' }))
vi.mock('electron', () => ({ app: { getPath: () => '/unused' }, clipboard: {}, nativeImage: {} }))
vi.mock('../../desktop-shell/app-paths', () => ({
  appPaths: { userData: () => userData.path },
}))
// OCR is not what this test is about, and the real one needs a language model download.
vi.mock('../../utils/attachment-text-extraction', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/attachment-text-extraction')>()),
  extractAttachmentText: async () => '',
}))

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
/** Twelve image bytes are sixteen characters of base64, what the quota counts. */
const PNG_BASE64_LENGTH = 16
/** Room for two pasted images, not three. */
const QUOTA_BYTES = PNG_BASE64_LENGTH * 2 + 4
const QUOTA_REACHED =
  'Your unsent attachments have used up their space. Remove some from your drafts, or send them, to make room. OpenWaggle also clears an unsent attachment 24 hours after it was added.'
const DAY_MS = 24 * 60 * 60 * 1000

let root = ''
let runtime: ManagedRuntime.ManagedRuntime<
  SqlClient.SqlClient | SessionControlAttachmentService,
  unknown
>

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-attachment-quota-')))
  userData.path = root
  const sql = SqliteClient.layer({ filename: path.join(root, 'host.sqlite') })
  runtime = ManagedRuntime.make(
    Layer.mergeAll(
      sql,
      sessionControlAttachmentServiceLayer({ maxUnboundBytesPerOwner: QUOTA_BYTES }).pipe(
        Layer.provide(sql),
      ),
    ),
  )
  await runtime.runPromise(runAppDatabaseMigrations)
})

afterEach(async () => {
  await runtime.dispose()
  resetPreparedAttachmentRegistryForTests()
  resetImageUploadsForTests()
  await fs.rm(root, { recursive: true, force: true })
})

/** One Host UI request from the desktop app, answered by the Host's own dispatcher. */
async function hostUi(channel: HostBackedGuiChannel, args: readonly unknown[]) {
  const answer = await runtime.runPromise(
    fromAny<Effect.Effect<unknown, Error, SqlClient.SqlClient>, unknown>(
      dispatchHostUiRequest({
        caller: { callerId: 'gui:local-user' },
        negotiatedRevision: LOCAL_SESSION_MACHINE_WORK_REVISION,
        request: {
          contractVersion: HOST_UI_CONTRACT_VERSION,
          requestId: randomUUID(),
          channel,
          args: args.map((value) =>
            value === undefined
              ? { kind: 'undefined' as const }
              : { kind: 'value' as const, value: toHostUiJsonValue(value) },
          ),
        },
      }),
    ),
  )
  const response = fromAny<{ response: { result: { kind: string; value?: unknown } } }, unknown>(
    answer,
  ).response
  return response.result.kind === 'value' ? response.result.value : undefined
}

async function pasteImage(name: string) {
  const prepared = await hostUi('attachments:prepare-image-from-base64', [
    PNG_BYTES.toString('base64'),
    name,
    'image/png',
  ])
  const attachment: PreparedAttachment = decodeUnknownExactOrThrow(
    preparedAttachmentSchema,
    prepared,
  )
  return attachment
}

async function unboundRowCount() {
  return runtime.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const rows = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM session_prepared_attachments WHERE session_id IS NULL
      `
      return rows[0]?.count ?? 0
    }),
  )
}

describe('the Session Host attachment quota', () => {
  it('stops counting a pasted image once its chip is removed', async () => {
    const first = await pasteImage('first.png')
    await pasteImage('second.png')
    await expect(pasteImage('third.png')).rejects.toThrow(QUOTA_REACHED)

    await hostUi('attachments:discard', [first])

    expect(await unboundRowCount()).toBe(1)
    await expect(pasteImage('third.png')).resolves.toMatchObject({ name: 'third.png' })
  })

  it('stops counting attachments once they are sent', async () => {
    const first = await pasteImage('first.png')
    const second = await pasteImage('second.png')
    await expect(pasteImage('third.png')).rejects.toThrow(QUOTA_REACHED)

    await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO sessions (id, pi_session_id, title, created_at, updated_at) VALUES ('session-a', 'pi-a', 'A', 1, 2)`
        const attachments = yield* SessionControlAttachmentService
        yield* attachments.bind({
          attachmentIds: [first.id, second.id],
          sessionId: 'session-a',
          ownerCallerId: 'gui:local-user',
        })
      }),
    )

    await expect(pasteImage('third.png')).resolves.toMatchObject({ name: 'third.png' })
  })

  it('stops counting an unsent attachment 24 hours after it was added', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await pasteImage('first.png')
      await pasteImage('second.png')
      await expect(pasteImage('third.png')).rejects.toThrow(QUOTA_REACHED)

      vi.setSystemTime(Date.now() + DAY_MS)

      await expect(pasteImage('third.png')).resolves.toMatchObject({ name: 'third.png' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops counting a long paste once its chip is removed, and keeps the person’s files', async () => {
    const project = path.join(root, 'project')
    await fs.mkdir(project)
    const picked = path.join(project, 'notes.txt')
    await fs.writeFile(picked, 'twelve bytes')
    const text = await hostUi('attachments:prepare-from-text', ['x'.repeat(12), 'operation-1'])
    const files = await hostUi('attachments:prepare', [project, [picked]])

    await hostUi('attachments:discard', [text])
    for (const file of fromAny<readonly unknown[], unknown>(files)) {
      await hostUi('attachments:discard', [file])
    }

    expect(await unboundRowCount()).toBe(0)
    await expect(fs.readFile(picked, 'utf8')).resolves.toBe('twelve bytes')
  })

  it('leaves an attachment a Session already holds', async () => {
    const image = await pasteImage('sent.png')
    await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO sessions (id, pi_session_id, title, created_at, updated_at) VALUES ('session-a', 'pi-a', 'A', 1, 2)`
        yield* sql`UPDATE session_prepared_attachments SET session_id = 'session-a' WHERE id = ${image.id}`
      }),
    )

    await hostUi('attachments:discard', [{ ...image, origin: 'user-file' }])

    const held = await runtime.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        return yield* sql`SELECT id FROM session_prepared_attachments WHERE id = ${image.id}`
      }),
    )
    expect(held).toHaveLength(1)
  })

  it('refuses a large image the quota cannot take before its first part, with the quota message', async () => {
    await pasteImage('first.png')
    const uploadId = randomUUID()

    // Twelve more bytes still fit; twenty-one (twenty-eight as base64) do not.
    await expect(hostUi('attachments:begin-image-upload', [uploadId, 21])).rejects.toThrow(
      QUOTA_REACHED,
    )
    await expect(
      hostUi('attachments:upload-image-chunk', [uploadId, 0, PNG_BYTES.toString('base64')]),
    ).rejects.toThrow('has not begun')
    await expect(hostUi('attachments:begin-image-upload', [randomUUID(), 12])).resolves.toBe(
      undefined,
    )
  })
})
