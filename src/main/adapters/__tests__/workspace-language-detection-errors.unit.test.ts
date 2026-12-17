import * as Effect from 'effect/Effect'
import type * as FileSystem from 'effect/FileSystem'
import type { PlatformError } from 'effect/PlatformError'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { vscodeLanguageAssociation } from '../workspace-language-detection'
import {
  fakeFile,
  fileInfo,
  fileSystemFailure,
  installFileSystemOverrides,
  openingFile,
  restoreNodePlatformServices,
} from '../../test-support/platform-file-system'

const MAX_SETTINGS_BYTES = 1024 * 1024

interface SettingsFile {
  lstat: () => Effect.Effect<FileSystem.File.Info, PlatformError>
  stat: () => Effect.Effect<FileSystem.File.Info, PlatformError>
  /** Bytes handed out per read, so a test can force short reads. */
  chunkBytes: number
  source: string
  readFailure: PlatformError | null
}

const close = vi.fn()
const open = vi.fn()
const read = vi.fn()
let settings: SettingsFile

function settingsFile(source: string) {
  const file: SettingsFile = {
    lstat: () => Effect.succeed(fileInfo('File', source.length)),
    stat: () => Effect.succeed(fileInfo('File', source.length)),
    chunkBytes: Number.MAX_SAFE_INTEGER,
    source,
    readFailure: null,
  }
  return file
}

function readSettings(buffer: Uint8Array, options?: FileSystem.File.ReadOptions) {
  read(buffer, options)
  if (settings.readFailure) return Effect.fail(settings.readFailure)
  const bytes = new TextEncoder().encode(settings.source)
  const start = Number(options?.position ?? BigInt(0))
  const chunk = bytes.subarray(start, start + Math.min(buffer.length, settings.chunkBytes))
  buffer.set(chunk)
  return Effect.succeed<number>(chunk.length)
}

describe('workspace language detection I/O boundaries', () => {
  beforeEach(() => {
    close.mockReset()
    open.mockReset()
    read.mockReset()
    settings = settingsFile('{}')
    installFileSystemOverrides(() => ({
      lstat: () => settings.lstat(),
      realPath: (path) => Effect.succeed(path),
      open: () => {
        open()
        return openingFile(fakeFile({ stat: settings.stat(), read: readSettings }), close)
      },
    }))
  })

  afterEach(() => {
    restoreNodePlatformServices()
  })

  it('treats only a missing VS Code settings file as optional', async () => {
    settings.lstat = () => Effect.fail(fileSystemFailure('NotFound', 'lstat'))

    await expect(vscodeLanguageAssociation('/missing-project', 'page.templ')).resolves.toBeNull()
  })

  it.each(['PermissionDenied', 'Unknown'] as const)(
    'propagates a %s settings stat failure',
    async (tag) => {
      const failure = fileSystemFailure(tag, 'lstat')
      settings.lstat = () => Effect.fail(failure)

      await expect(vscodeLanguageAssociation(`/${tag}-project`, 'page.templ')).rejects.toBe(failure)
    },
  )

  it('propagates an operational settings read failure', async () => {
    const failure = fileSystemFailure('Unknown', 'read')
    settings.readFailure = failure

    await expect(vscodeLanguageAssociation('/unreadable-project', 'page.templ')).rejects.toBe(
      failure,
    )
    expect(close).toHaveBeenCalledOnce()
  })

  it('continues bounded reads after a legal short read', async () => {
    settings = settingsFile(JSON.stringify({ 'files.associations': { '*.templ': 'html' } }))
    settings.chunkBytes = 7

    await expect(vscodeLanguageAssociation('/short-read-project', 'page.templ')).resolves.toBe(
      'html',
    )
    expect(read.mock.calls.length).toBeGreaterThan(1)
  })

  it('reloads associations when the settings text changes with the same metadata', async () => {
    settings = settingsFile(JSON.stringify({ 'files.associations': { '*.templ': 'html' } }))

    await expect(vscodeLanguageAssociation('/identity-project', 'page.templ')).resolves.toBe('html')
    settings.source = JSON.stringify({ 'files.associations': { '*.templ': 'json' } })
    await expect(vscodeLanguageAssociation('/identity-project', 'page.templ')).resolves.toBe('json')
  })

  it('rejects oversized settings before reading their contents', async () => {
    settings.stat = () => Effect.succeed(fileInfo('File', MAX_SETTINGS_BYTES + 1))

    await expect(vscodeLanguageAssociation('/oversized-project', 'page.templ')).rejects.toThrow(
      'VS Code workspace settings are limited to 1 MiB.',
    )
    expect(read).not.toHaveBeenCalled()
  })

  it('rejects settings symlinks before opening their targets', async () => {
    settings.lstat = () => Effect.succeed(fileInfo('SymbolicLink', 0))

    await expect(vscodeLanguageAssociation('/linked-project', 'page.templ')).rejects.toThrow(
      'regular non-symlink file',
    )
    expect(open).not.toHaveBeenCalled()
  })

  it('rejects non-regular settings handles before reading', async () => {
    settings.stat = () => Effect.succeed(fileInfo('CharacterDevice', 0))

    await expect(vscodeLanguageAssociation('/device-project', 'page.templ')).rejects.toThrow(
      'regular non-symlink file',
    )
    expect(read).not.toHaveBeenCalled()
  })
})
