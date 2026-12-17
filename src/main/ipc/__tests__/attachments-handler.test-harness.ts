/*
 * The Session Host's attachment operations (ADR 0079) against an in-memory file system: the
 * Host's own preparation reads the files, and the prepared-attachment registry is written there.
 */
import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { type Mock, vi } from 'vitest'
import type { PreparedAttachment } from '@shared/types/agent'
import type { HOST_UI_REVISION_35_ATTACHMENTS_CHANNELS } from '@shared/types/host-ui-machine-channels/attachments'
import {
  SessionControlAttachmentService,
  type SessionControlAttachmentServiceShape,
} from '../../ports/session-control-attachment-service'
import { resetAttachmentExtractionMocks } from './attachment-extraction-mocks.test-support'
import { installMockedDiskInEachTest } from './attachment-file-system.test-support'
import {
  type AttachmentFileFixture,
  createAttachmentFileHandle,
} from './attachment-file-handle.test-support'

type TestMock = ReturnType<typeof vi.fn>
type PrepareAttachmentsInput = Parameters<SessionControlAttachmentServiceShape['prepare']>[0]
type PrepareAttachmentsMock = Mock<
  (input: PrepareAttachmentsInput) => Promise<readonly PreparedAttachment[]>
>
/** A stand-in for an async `node:fs/promises` function. */
type AsyncTestMock = Mock<(...args: never[]) => Promise<unknown>>

interface AttachmentHandlerMocks {
  readonly createLoggerMock: TestMock
  readonly attachmentsLoggerMock: {
    readonly debug: TestMock
    readonly info: TestMock
    readonly warn: TestMock
    readonly error: TestMock
  }
  readonly statMock: AsyncTestMock
  readonly readFileMock: AsyncTestMock
  readonly writeFileMock: AsyncTestMock
  readonly renameMock: AsyncTestMock
  readonly rmMock: AsyncTestMock
  readonly realpathMock: AsyncTestMock
  readonly mkdirMock: AsyncTestMock
  readonly openMock: AsyncTestMock
  readonly readdirMock: AsyncTestMock
  readonly unlinkMock: AsyncTestMock
  readonly appGetPathMock: TestMock
  readonly broadcastToWindowsMock: TestMock
  readonly showMessageBoxMock: TestMock
  readonly prepareAttachmentsMock: PrepareAttachmentsMock
  readonly files: Map<string, AttachmentFileFixture>
}

const mocks: AttachmentHandlerMocks = vi.hoisted(() => ({
  createLoggerMock: vi.fn(),
  attachmentsLoggerMock: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
  statMock: vi.fn(),
  readFileMock: vi.fn(),
  writeFileMock: vi.fn(),
  renameMock: vi.fn(),
  rmMock: vi.fn(),
  realpathMock: vi.fn(),
  mkdirMock: vi.fn(),
  openMock: vi.fn(),
  readdirMock: vi.fn(),
  unlinkMock: vi.fn(),
  appGetPathMock: vi.fn(),
  broadcastToWindowsMock: vi.fn(),
  showMessageBoxMock: vi.fn(),
  prepareAttachmentsMock:
    vi.fn<(input: PrepareAttachmentsInput) => Promise<readonly PreparedAttachment[]>>(),
  files: new Map<string, AttachmentFileFixture>(),
}))

export const createLoggerMock: TestMock = mocks.createLoggerMock
export const attachmentsLoggerMock: AttachmentHandlerMocks['attachmentsLoggerMock'] =
  mocks.attachmentsLoggerMock
export const statMock: AsyncTestMock = mocks.statMock
export const readFileMock: AsyncTestMock = mocks.readFileMock
export const writeFileMock: AsyncTestMock = mocks.writeFileMock
export const renameMock: AsyncTestMock = mocks.renameMock
export const rmMock: AsyncTestMock = mocks.rmMock
export const realpathMock: AsyncTestMock = mocks.realpathMock
export const mkdirMock: AsyncTestMock = mocks.mkdirMock
export const openMock: AsyncTestMock = mocks.openMock
export const readdirMock: AsyncTestMock = mocks.readdirMock
export const unlinkMock: AsyncTestMock = mocks.unlinkMock
export const appGetPathMock: TestMock = mocks.appGetPathMock
export const broadcastToWindowsMock: TestMock = mocks.broadcastToWindowsMock
export const showMessageBoxMock: TestMock = mocks.showMessageBoxMock
/** The Host's attachment store's `prepare`, which reads each file through the in-memory disk. */
export const prepareAttachmentsMock: PrepareAttachmentsMock = mocks.prepareAttachmentsMock
export const files: Map<string, AttachmentFileFixture> = mocks.files

vi.mock('../../logger', () => ({
  createLogger: mocks.createLoggerMock.mockImplementation(() => mocks.attachmentsLoggerMock),
}))

vi.mock('node:fs/promises', () => ({
  default: {
    stat: mocks.statMock,
    readFile: mocks.readFileMock,
    writeFile: mocks.writeFileMock,
    rename: mocks.renameMock,
    rm: mocks.rmMock,
    realpath: mocks.realpathMock,
    mkdir: mocks.mkdirMock,
    open: mocks.openMock,
    readdir: mocks.readdirMock,
    unlink: mocks.unlinkMock,
  },
  stat: mocks.statMock,
  readFile: mocks.readFileMock,
  writeFile: mocks.writeFileMock,
  rename: mocks.renameMock,
  rm: mocks.rmMock,
  realpath: mocks.realpathMock,
  mkdir: mocks.mkdirMock,
  open: mocks.openMock,
  readdir: mocks.readdirMock,
  unlink: mocks.unlinkMock,
}))

vi.mock('../../utils/broadcast', () => ({
  broadcastToWindows: mocks.broadcastToWindowsMock,
}))

vi.mock('electron', () => ({
  app: {
    getPath: mocks.appGetPathMock,
  },
  dialog: {
    showMessageBox: mocks.showMessageBoxMock,
  },
}))

// The Host's attachment code reads and writes through the platform FileSystem as well (ADR 0089).
installMockedDiskInEachTest(mocks)

type AttachmentChannel = (typeof HOST_UI_REVISION_35_ATTACHMENTS_CHANNELS)[number]

const TestAttachmentStore = Layer.succeed(
  SessionControlAttachmentService,
  SessionControlAttachmentService.of(
    fromAny<SessionControlAttachmentServiceShape, unknown>({
      prepare: (input: PrepareAttachmentsInput) =>
        Effect.tryPromise({
          try: () => mocks.prepareAttachmentsMock(input),
          catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
        }),
      // The quota is the real service's; `host-attachment-quota.integration.test.ts` covers it.
      assertCapacity: () => Effect.void,
      discardUnbound: () => Effect.void,
    }),
  ),
)

/** Runs a Host effect that needs only the attachment store. */
export function runWithAttachmentStore<A, E>(
  effect: Effect.Effect<A, E, SessionControlAttachmentService>,
) {
  return Effect.runPromise(effect.pipe(Effect.provide(TestAttachmentStore)))
}

/** Calls a channel the Session Host answers, as the window's relay would. */
export async function hostOperation(channel: AttachmentChannel) {
  const { dispatchHostUiAttachmentsOperation } =
    await import('../../application/host-ui-attachments-dispatcher')
  return (...args: unknown[]) =>
    runWithAttachmentStore(
      fromAny<Effect.Effect<unknown, unknown, SessionControlAttachmentService>, unknown>(
        dispatchHostUiAttachmentsOperation(channel, args, { negotiatedRevision: undefined }),
      ),
    )
}

export function registerFile(
  path: string,
  content: string | Buffer,
  size?: number,
  mtimeMs = Date.now(),
) {
  const buffer = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
  files.set(path, {
    size: size ?? buffer.length,
    content: buffer,
    isFile: true,
    isDirectory: false,
    mtimeMs,
  })
}

export function registerDirectory(path: string, mtimeMs = Date.now()) {
  files.set(path, {
    size: 0,
    content: Buffer.alloc(0),
    isFile: false,
    isDirectory: true,
    mtimeMs,
  })
}

/** Resets the mocks and the Host's attachment state; loaded after the mocks, never before. */
export async function resetAttachmentHandlerMocks() {
  createLoggerMock.mockReset()
  createLoggerMock.mockImplementation(() => attachmentsLoggerMock)
  attachmentsLoggerMock.debug.mockReset()
  attachmentsLoggerMock.info.mockReset()
  attachmentsLoggerMock.warn.mockReset()
  attachmentsLoggerMock.error.mockReset()
  prepareAttachmentsMock.mockReset()
  prepareAttachmentsMock.mockImplementation(async (input: PrepareAttachmentsInput) => {
    const { prepareAttachmentFiles, toPublicPreparedAttachment } =
      await import('../../utils/attachment-preparation')
    const attachments = await prepareAttachmentFiles({
      baseDirectory: input.baseDirectory,
      entries: input.entries,
      ...(input.forChat ? { forChat: true } : {}),
    })
    return attachments.map(toPublicPreparedAttachment)
  })
  const registry = await import('../../utils/attachment-registry')
  registry.resetPreparedAttachmentRegistryForTests()
  const uploads = await import('../../utils/attachment-image-upload')
  uploads.resetImageUploadsForTests()
  statMock.mockReset()
  readFileMock.mockReset()
  writeFileMock.mockReset()
  renameMock.mockReset()
  rmMock.mockReset()
  realpathMock.mockReset()
  mkdirMock.mockReset()
  openMock.mockReset()
  readdirMock.mockReset()
  unlinkMock.mockReset()
  appGetPathMock.mockReset()
  broadcastToWindowsMock.mockReset()
  resetAttachmentExtractionMocks()
  showMessageBoxMock.mockReset()
  files.clear()
  registerDirectory('/tmp/repo')

  statMock.mockImplementation(async (filePath: string) => {
    const file = files.get(filePath)
    if (!file) {
      throw new Error(`ENOENT: ${filePath}`)
    }
    return {
      size: file.size,
      isFile: () => file.isFile,
      isDirectory: () => file.isDirectory,
      mtimeMs: file.mtimeMs,
    }
  })

  readFileMock.mockImplementation(async (filePath: string) => {
    const file = files.get(filePath)
    if (!file) {
      throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' })
    }
    return file.content
  })
  writeFileMock.mockImplementation(
    async (
      filePath: string,
      content: string | Uint8Array,
      options?: { readonly flag?: string },
    ) => {
      const bytes =
        typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content)
      const existing = options?.flag === 'a' ? files.get(filePath)?.content : undefined
      registerFile(filePath, existing ? Buffer.concat([existing, bytes]) : bytes)
    },
  )
  renameMock.mockImplementation(async (sourcePath: string, destinationPath: string) => {
    const source = files.get(sourcePath)
    if (!source) throw new Error(`ENOENT: ${sourcePath}`)
    files.set(destinationPath, source)
    files.delete(sourcePath)
  })
  rmMock.mockImplementation(
    async (filePath: string, options?: { readonly recursive?: boolean }) => {
      files.delete(filePath)
      if (!options?.recursive) return
      for (const entry of [...files.keys()]) {
        if (entry.startsWith(`${filePath}/`)) files.delete(entry)
      }
    },
  )

  realpathMock.mockImplementation(async (filePath: string) => {
    if (filePath === '/tmp/repo') return '/tmp/repo'
    const file = files.get(filePath)
    if (file) return filePath
    // The folder of a file the disk holds is there too.
    if ([...files.keys()].some((entry) => entry.startsWith(`${filePath}/`))) return filePath
    throw new Error(`ENOENT: ${filePath}`)
  })
  mkdirMock.mockImplementation(async (directoryPath: string) => {
    registerDirectory(directoryPath)
  })
  openMock.mockImplementation(async (filePath: string) =>
    createAttachmentFileHandle({ filePath, files, persistWrittenFile: registerFile }),
  )
  readdirMock.mockResolvedValue([])
  unlinkMock.mockImplementation(async (filePath: string) => {
    files.delete(filePath)
  })
  appGetPathMock.mockReturnValue('/tmp/user-data')

  showMessageBoxMock.mockResolvedValue({ response: 0 })
}
