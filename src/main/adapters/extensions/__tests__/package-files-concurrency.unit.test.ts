import * as ByteSize from 'effect/ByteSize'
import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import * as Option from 'effect/Option'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  calculateBuildPlanHash,
  calculateContentHash,
  validateDeclaredFiles,
} from '../package-files'
import { installFileSystemOverrides } from '../../../test-support/platform-file-system'

function pendingOperation() {
  let release: (() => void) | undefined
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    pending,
    release: () => release?.(),
  }
}

const readFileMock = vi.fn<(filePath: string) => Promise<Uint8Array>>()
/** Looks a name up as the stored-case real path walks each path: blocked for the files. */
const lstatMock = vi.fn<(filePath: string) => Promise<FileSystem.File.Info>>()
const statMock = vi.fn<(filePath: string) => Promise<FileSystem.File.Info>>()

/** A stat answer for something that is not a file. */
const NOT_A_FILE: FileSystem.File.Info = {
  type: 'Directory',
  mtime: Option.none(),
  atime: Option.none(),
  birthtime: Option.none(),
  dev: 0n,
  ino: Option.none(),
  mode: 0o755,
  nlink: Option.none(),
  uid: Option.none(),
  gid: Option.none(),
  rdev: Option.none(),
  size: ByteSize.bytes(0),
  blksize: Option.none(),
  blocks: Option.none(),
}

describe('extension package file concurrency', () => {
  let restore = () => {}

  beforeEach(() => {
    readFileMock.mockReset()
    lstatMock.mockReset()
    statMock.mockReset()
    statMock.mockResolvedValue(NOT_A_FILE)
    restore = installFileSystemOverrides({
      readFile: (filePath) => Effect.promise(() => readFileMock(filePath)),
      lstat: (filePath) => Effect.promise(() => lstatMock(filePath)),
      readDirectory: () => Effect.succeed([]),
      stat: (filePath) => Effect.promise(() => statMock(filePath)),
    }).restore
  })

  afterEach(() => restore())

  it('inspects independent declared files concurrently while preserving diagnostic order', async () => {
    const operation = pendingOperation()
    lstatMock.mockImplementation(async (filePath: string) => {
      if (filePath !== '/extension') await operation.pending
      return NOT_A_FILE
    })

    const validation = validateDeclaredFiles({
      packagePath: '/extension',
      relativePaths: ['first.js', 'second.js'],
      label: 'built artifact',
      missingCode: 'built-artifact-missing',
    })
    await vi.waitFor(() => {
      expect(lstatMock).toHaveBeenCalledWith('/extension/first.js')
      expect(lstatMock).toHaveBeenCalledWith('/extension/second.js')
    })
    operation.release()

    await expect(validation).resolves.toMatchObject([
      { code: 'built-artifact-missing', path: '/extension/first.js' },
      { code: 'built-artifact-missing', path: '/extension/second.js' },
    ])
  })

  it('reads independent hash inputs concurrently before applying them in deterministic order', async () => {
    const operation = pendingOperation()
    lstatMock.mockImplementation(async (filePath: string) => {
      if (filePath !== '/extension') await operation.pending
      return NOT_A_FILE
    })
    readFileMock.mockResolvedValue(new TextEncoder().encode('content'))

    const calculation = calculateContentHash('/extension', '{}', {
      builtArtifacts: ['second.js', 'first.js'],
      runtimeFiles: [],
    })
    await vi.waitFor(() => {
      expect(lstatMock).toHaveBeenCalledWith('/extension/first.js')
      expect(lstatMock).toHaveBeenCalledWith('/extension/second.js')
    })
    operation.release()

    await expect(calculation).resolves.toMatchObject({
      contentHash: expect.any(String),
      diagnostics: [],
    })
  })

  it('reads independent build-plan inputs concurrently before applying them in deterministic order', async () => {
    const operation = pendingOperation()
    lstatMock.mockImplementation(async (filePath: string) => {
      if (filePath !== '/extension') await operation.pending
      return NOT_A_FILE
    })
    readFileMock.mockResolvedValue(new TextEncoder().encode('source'))

    const calculation = calculateBuildPlanHash('/extension', '{}', {
      sourceFiles: ['second.ts', 'first.ts'],
      buildCommand: 'pnpm build',
    })
    await vi.waitFor(() => {
      expect(lstatMock).toHaveBeenCalledWith('/extension/first.ts')
      expect(lstatMock).toHaveBeenCalledWith('/extension/second.ts')
    })
    operation.release()

    await expect(calculation).resolves.toMatchObject({
      contentHash: expect.any(String),
      diagnostics: [],
    })
  })
})
