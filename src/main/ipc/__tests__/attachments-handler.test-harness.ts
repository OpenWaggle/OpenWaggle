import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { type Mock, vi } from 'vitest'
import { resetAttachmentExtractionMocks } from './attachment-extraction-mocks.test-support'
import {
  type AttachmentFileFixture,
  createAttachmentFileHandle,
} from './attachment-file-handle.test-support'

type TestMock = ReturnType<typeof vi.fn>
/** A stand-in for an async `node:fs/promises` function. */
type AsyncTestMock = Mock<(...args: never[]) => Promise<unknown>>

interface AttachmentHandlerMocks {
  readonly typedHandleMock: TestMock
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
  readonly dispatchLocalSessionCommandMock: TestMock
  readonly files: Map<string, AttachmentFileFixture>
}

const mocks: AttachmentHandlerMocks = vi.hoisted(() => ({
  typedHandleMock: vi.fn(),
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
  dispatchLocalSessionCommandMock: vi.fn(),
  files: new Map<string, AttachmentFileFixture>(),
}))

export const typedHandleMock: TestMock = mocks.typedHandleMock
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
export const dispatchLocalSessionCommandMock: TestMock = mocks.dispatchLocalSessionCommandMock
export const files: Map<string, AttachmentFileFixture> = mocks.files

vi.mock('../typed-ipc', () => ({
  typedHandle: typedHandleMock,
}))

vi.mock('../../application/local-session-command-dispatcher', () => ({
  dispatchLocalSessionCommand: dispatchLocalSessionCommandMock,
}))
vi.mock('../../application/gui-session-command', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../application/gui-session-command')>()),
  dispatchGuiSessionCommand: dispatchLocalSessionCommandMock,
}))

vi.mock('../../logger', () => ({
  createLogger: createLoggerMock.mockImplementation(() => attachmentsLoggerMock),
}))

vi.mock('node:fs/promises', () => ({
  default: {
    stat: statMock,
    readFile: readFileMock,
    writeFile: writeFileMock,
    rename: renameMock,
    rm: rmMock,
    realpath: realpathMock,
    mkdir: mkdirMock,
    open: openMock,
    readdir: readdirMock,
    unlink: unlinkMock,
  },
  stat: statMock,
  readFile: readFileMock,
  writeFile: writeFileMock,
  rename: renameMock,
  rm: rmMock,
  realpath: realpathMock,
  mkdir: mkdirMock,
  open: openMock,
  readdir: readdirMock,
  unlink: unlinkMock,
}))

vi.mock('../../utils/broadcast', () => ({
  broadcastToWindows: broadcastToWindowsMock,
}))

vi.mock('electron', () => ({
  app: {
    getPath: appGetPathMock,
  },
  dialog: {
    showMessageBox: showMessageBoxMock,
  },
}))

export function registeredHandler(name: string) {
  const call = typedHandleMock.mock.calls.find((c: unknown[]) => c[0] === name)
  const handler = call?.[1]
  if (typeof handler !== 'function') {
    return undefined
  }
  return (...args: unknown[]) => Effect.runPromise(handler(...args))
}

export function loadAttachmentHandlers() {
  return import('../attachments-handler')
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

export function resetAttachmentHandlerMocks() {
  typedHandleMock.mockReset()
  createLoggerMock.mockReset()
  createLoggerMock.mockImplementation(() => attachmentsLoggerMock)
  attachmentsLoggerMock.debug.mockReset()
  attachmentsLoggerMock.info.mockReset()
  attachmentsLoggerMock.warn.mockReset()
  attachmentsLoggerMock.error.mockReset()
  dispatchLocalSessionCommandMock.mockReset()
  dispatchLocalSessionCommandMock.mockImplementation((rawInput: unknown) =>
    Effect.promise(async () => {
      const input = fromAny<
        {
          readonly caller: { readonly workingDirectory: string }
          readonly payload: {
            readonly request: {
              readonly requestId: string
              readonly entries: readonly {
                readonly path: string
                readonly origin?: 'user-file' | 'auto-paste-text'
              }[]
              readonly forChat?: true
            }
          }
        },
        unknown
      >(rawInput)
      const { prepareAttachmentFiles, toPublicPreparedAttachment } =
        await import('../../utils/attachment-preparation')
      const { decodeLocalSessionCommandResponse } =
        await import('../../session-host/local-session-client-response')
      const attachments = await prepareAttachmentFiles({
        baseDirectory: input.caller.workingDirectory,
        entries: input.payload.request.entries,
        ...(input.payload.request.forChat ? { forChat: true } : {}),
      })
      return decodeLocalSessionCommandResponse(
        {
          kind: 'response',
          requestId: input.payload.request.requestId,
          payload: {
            contract: 'local-attachments-v1',
            response: {
              requestId: input.payload.request.requestId,
              attachments: attachments.map(toPublicPreparedAttachment),
            },
          },
        },
        input.payload.request.requestId,
      )
    }),
  )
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
  writeFileMock.mockImplementation(async (filePath: string, content: string | Buffer) => {
    registerFile(filePath, content)
  })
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
