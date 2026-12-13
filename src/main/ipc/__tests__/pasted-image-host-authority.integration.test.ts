import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as SqlClient from 'effect/sql/SqlClient'
import * as SqliteClient from '../../services/sqlite-client'
import { toHostUiJsonValue } from '@shared/host-ui-json'
import { decodeUnknownExactOrThrow } from '@shared/schema'
import { decodeLocalSessionCommandPayloadForRevision } from '@shared/schemas/local-session-protocol'
import { agentSendPayloadSchema, preparedAttachmentSchema } from '@shared/schemas/validation'
import type { PreparedAttachment } from '@shared/types/agent'
import { ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES } from '@shared/types/host-ui-machine-channels/attachments'
import { fromAny } from '@total-typescript/shoehorn'
import { Effect, Layer, ManagedRuntime } from 'effect'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  configureGuiSessionCommandClient,
  invokeConfiguredHostUiRaw,
} from '../../application/gui-session-command-router'
import {
  dispatchHostUiAttachmentsOperation,
  isHostUiAttachmentsChannel,
} from '../../application/host-ui-attachments-dispatcher'
import { sessionControlAttachmentServiceLayer } from '../../adapters/session-control-attachment-service'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import { runAppDatabaseMigrations } from '../../services/database-service'
import { createLocalSessionAuthenticator } from '../../session-host/local-session-authenticator'
import {
  type LocalSessionHostRuntime,
  startLocalSessionHost,
} from '../../session-host/local-session-host-runtime'
import {
  prepareLocalSessionHostPaths,
  resolveLocalSessionHostPaths,
} from '../../session-host/local-session-paths'
import { ensureLocalUserCredential } from '../../session-host/local-user-credential'
import {
  resetPreparedAttachmentRegistryForTests,
  resolvePreparedAttachmentCapability,
} from '../../utils/attachment-registry'
import { relayPastedImageToHost } from '../attachment-image-relay'

const appUserData = vi.hoisted(() => ({ path: '/unused' }))

vi.mock('electron', () => ({ app: { getPath: () => '/unused' }, clipboard: {}, nativeImage: {} }))
vi.mock('../../desktop-shell/app-paths', () => ({
  appPaths: { userData: () => appUserData.path },
}))
// The real decode runs libheif in a worker; what matters here is where its JPEG ends up.
vi.mock('../../utils/heic-image-conversion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/heic-image-conversion')>()),
  convertHeicToAttachmentImage: async (input: { readonly fileName: string }) => ({
    bytes: JPEG_BYTES,
    fileName: input.fileName.replace(/\.hei[cf]$/iu, '.jpg'),
    mimeType: 'image/jpeg',
  }),
}))
// OCR is not what this test is about, and the real one needs a language model download.
vi.mock('../../utils/attachment-text-extraction', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/attachment-text-extraction')>()),
  extractAttachmentText: async () => 'OCR text',
}))

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const HEIC_BYTES = Buffer.from('heic-photo-bytes')
const JPEG_BYTES = vi.hoisted(() => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]))

let root: string
let host: LocalSessionHostRuntime | undefined
let database: ManagedRuntime.ManagedRuntime<
  SqlClient.SqlClient | SessionControlAttachmentService,
  unknown
>
let paths: ReturnType<typeof resolveLocalSessionHostPaths>

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ow-pasted-image-host-')))
  appUserData.path = path.join(root, 'gui')
  paths = resolveLocalSessionHostPaths({ userDataRoot: root })
  const sqlLayer = SqliteClient.layer({ filename: path.join(root, 'attachments.sqlite') })
  database = ManagedRuntime.make(
    Layer.mergeAll(sqlLayer, sessionControlAttachmentServiceLayer().pipe(Layer.provide(sqlLayer))),
  )
  await database.runPromise(runAppDatabaseMigrations)
  await database.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`INSERT INTO sessions (id, pi_session_id, title, created_at, updated_at) VALUES ('session-a', 'pi-a', 'A', 1, 2)`
    }),
  )
  await prepareLocalSessionHostPaths(paths)
  const credential = await ensureLocalUserCredential(paths.credentialPath)
  host = await startLocalSessionHost({
    endpoint: paths.endpoint,
    databasePath: paths.databasePath,
    idleGracePeriodMs: 60_000,
    authenticate: createLocalSessionAuthenticator({ localUserCredential: credential }),
    // The Session Host answers the attachment area's Host UI channels (ADR 0079).
    dispatch: async ({ payload, negotiatedRevision }) => {
      const command = decodeLocalSessionCommandPayloadForRevision(payload, negotiatedRevision)
      if (
        command.contract !== 'host-ui-v1' ||
        !isHostUiAttachmentsChannel(command.request.channel)
      ) {
        throw new Error('Unexpected Host request.')
      }
      const args = command.request.args.map((argument) =>
        argument.kind === 'undefined' ? undefined : argument.value,
      )
      const result = await database.runPromise(
        fromAny<Effect.Effect<unknown, unknown, SessionControlAttachmentService>, unknown>(
          dispatchHostUiAttachmentsOperation(command.request.channel, args, { negotiatedRevision }),
        ),
      )
      return {
        contract: 'host-ui-v1',
        response: {
          contractVersion: command.request.contractVersion,
          requestId: command.request.requestId,
          channel: command.request.channel,
          result:
            result === undefined
              ? { kind: 'undefined' }
              : { kind: 'value', value: toHostUiJsonValue(result) },
        },
      }
    },
  })
  configureGuiSessionCommandClient({ paths, clientVersion: 'test' })
})

afterEach(async () => {
  configureGuiSessionCommandClient(null)
  await host?.stop()
  host = undefined
  await database.dispose()
  resetPreparedAttachmentRegistryForTests()
  if (paths.endpointDirectory !== null && paths.endpointDirectory !== paths.stateRoot) {
    await fs.rm(paths.endpointDirectory, { recursive: true, force: true })
  }
  await fs.rm(root, { recursive: true, force: true })
})

/** The window's relay of a pasted image, through the real Local Session client and server. */
async function prepareRegisteredImageAttachmentFromBytes(input: {
  readonly bytes: Uint8Array
  readonly fileName: string
  readonly mimeType: string
}) {
  const result = await relayPastedImageToHost(input.bytes, input.fileName, input.mimeType)
  return decodeUnknownExactOrThrow(preparedAttachmentSchema, result)
}

async function discardRegisteredImageAttachment(attachment: PreparedAttachment) {
  const remote = await invokeConfiguredHostUiRaw('attachments:discard', [attachment])
  if (!remote.handled) throw new Error('The test window is not attached.')
}

function resolveThroughHost(attachmentIds: readonly string[]) {
  return database.runPromise(
    Effect.gen(function* () {
      const service = yield* SessionControlAttachmentService
      return yield* service.resolve({
        attachmentIds,
        sessionId: 'session-a',
        ownerCallerId: 'gui:local-user',
      })
    }),
  )
}

// A pasted screenshot has no path, so the window sends its bytes. The Session Host binds only the
// attachments it prepared, so an image prepared in the window alone attached and then failed to
// send with "Attachment capability was not found" (#465).
it('sends a pasted image the Session Host prepared, under the name it was pasted as', async () => {
  const attachment = await prepareRegisteredImageAttachmentFromBytes({
    bytes: PNG_BYTES,
    fileName: 'pasted-image.png',
    mimeType: 'image/png',
  })

  expect(attachment).toMatchObject({
    kind: 'image',
    origin: 'session-resource',
    name: 'pasted-image.png',
    mimeType: 'image/png',
    sizeBytes: PNG_BYTES.byteLength,
  })
  await expect(resolvePreparedAttachmentCapability(attachment)).resolves.toEqual(attachment)

  // The composer's send boundary: it submits capability IDs, which the Host binds to the Session.
  const submission = decodeUnknownExactOrThrow(agentSendPayloadSchema, {
    text: 'What is in this screenshot?',
    attachments: [attachment],
  })
  const [sent] = await resolveThroughHost(submission.attachments.map(({ id }) => id))

  expect(sent).toMatchObject({ id: attachment.id, name: 'pasted-image.png', kind: 'image' })
  expect(sent?.source?.value).toBe(PNG_BYTES.toString('base64'))
})

it('discards a pasted image and the private directory its copy was written to', async () => {
  const attachment = await prepareRegisteredImageAttachmentFromBytes({
    bytes: PNG_BYTES,
    fileName: 'pasted-image.png',
    mimeType: 'image/png',
  })

  await discardRegisteredImageAttachment(attachment)

  await expect(fs.stat(path.dirname(attachment.path))).rejects.toThrow('ENOENT')
  await expect(resolvePreparedAttachmentCapability(attachment)).rejects.toThrow(
    'Attachment was not prepared by this app',
  )
})

it.each([
  { fileName: 'photo.heic', mimeType: '' },
  { fileName: 'photo', mimeType: 'image/heic-sequence' },
])(
  'sends a pasted HEIC ($mimeType) as the JPEG the Host decoded, with no copy of the original',
  async (input) => {
    const attachment = await prepareRegisteredImageAttachmentFromBytes({
      bytes: HEIC_BYTES,
      ...input,
    })

    expect(attachment).toMatchObject({
      origin: 'session-resource',
      name: 'photo.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: JPEG_BYTES.byteLength,
    })
    expect(path.basename(attachment.path)).toMatch(/^attachment-[0-9a-f-]+\.jpg$/u)
    const temp = await fs.readdir(path.join(appUserData.path, 'temp-attachments'))
    expect(temp).toEqual([path.basename(attachment.path)])
    const [sent] = await resolveThroughHost([attachment.id])
    expect(sent?.source?.value).toBe(JPEG_BYTES.toString('base64'))

    await discardRegisteredImageAttachment(attachment)

    await expect(fs.readdir(path.join(appUserData.path, 'temp-attachments'))).resolves.toEqual([])
  },
)

it('writes a resource title no platform can name a file after under a portable name', async () => {
  const attachment = await prepareRegisteredImageAttachmentFromBytes({
    bytes: PNG_BYTES,
    fileName: `${'a'.repeat(254)}.`,
    mimeType: 'image/png',
  })
  const reserved = await prepareRegisteredImageAttachmentFromBytes({
    bytes: PNG_BYTES,
    fileName: 'What is <this>? "draft" | v2*.png',
    mimeType: 'image/png',
  })
  const device = await prepareRegisteredImageAttachmentFromBytes({
    bytes: PNG_BYTES,
    fileName: 'con',
    mimeType: 'image/png',
  })

  expect(Buffer.byteLength(attachment.name)).toBeLessThanOrEqual(200)
  expect(attachment.name).toMatch(/^a+\.png$/u)
  expect(reserved.name).toBe('What is _this__ _draft_ _ v2_.png')
  expect(device.name).toBe('_con.png')
  await expect(resolveThroughHost([attachment.id, reserved.id, device.id])).resolves.toHaveLength(3)
})

// The window writes no copy of its own any more (ADR 0079): with no Host, nothing is written.
it('writes nothing when no Session Host is attached', async () => {
  configureGuiSessionCommandClient(null)

  await expect(
    prepareRegisteredImageAttachmentFromBytes({
      bytes: PNG_BYTES,
      fileName: 'pasted-image.png',
      mimeType: 'image/png',
    }),
  ).rejects.toThrow('not attached to the Session Host')

  await expect(fs.readdir(path.join(appUserData.path, 'temp-attachments'))).rejects.toThrow(
    'ENOENT',
  )
})

// An image up to 100 MiB is more than one Local Session message holds; it goes in parts.
it('sends an image larger than one Host call in parts, byte for byte', async () => {
  const bytes = Buffer.alloc(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES * 2 + 5, 7)
  PNG_BYTES.copy(bytes)

  const attachment = await prepareRegisteredImageAttachmentFromBytes({
    bytes,
    fileName: 'large-screenshot.png',
    mimeType: 'image/png',
  })

  expect(attachment).toMatchObject({ name: 'large-screenshot.png', sizeBytes: bytes.byteLength })
  const [sent] = await resolveThroughHost([attachment.id])
  expect(Buffer.from(sent?.source?.value ?? '', 'base64').equals(bytes)).toBe(true)
  const temp = await fs.readdir(path.join(appUserData.path, 'temp-attachments'))
  expect(temp).toHaveLength(1)
  await expect(
    fs.readdir(path.join(appUserData.path, 'temp-attachments', temp[0] ?? '')),
  ).resolves.toEqual(['large-screenshot.png'])
})
