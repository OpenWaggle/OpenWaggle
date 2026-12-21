import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  EXTENSIONS_DIRECTORY_LIMITS,
  EXTENSIONS_DIRECTORY_URL,
} from '@shared/extensions-directory/contract'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ExtensionDirectoryRepository } from '../../../ports/extension-directory-repository'
import { bindHostShellIdentityForTest } from '../../../test-support/host-shell-bindings'
import {
  automationExtensionDirectoryPath,
  type ExtensionDirectoryFetch,
  FilesystemExtensionDirectoryRepositoryLive,
  fetchPublishedExtensionDirectory,
  makeFilesystemExtensionDirectoryRepository,
} from '../extension-directory-repository'

const LIST = '{"formatVersion":1,"generatedAt":"2026-12-21T00:00:00Z","entries":[]}'

function answering(response: Response) {
  const fetchResource = vi.fn<ExtensionDirectoryFetch>(() => Promise.resolve(response))
  return fetchResource
}

// Round-3 review: the override applied without OPENWAGGLE_AUTOMATION=1.
describe('automationExtensionDirectoryPath', () => {
  it.each([
    [
      { OPENWAGGLE_AUTOMATION: '1', OPENWAGGLE_AUTOMATION_EXTENSIONS_DIRECTORY: '/qa.json' },
      '/qa.json',
    ],
    [{ OPENWAGGLE_AUTOMATION_EXTENSIONS_DIRECTORY: '/qa.json' }, null],
    [{ OPENWAGGLE_AUTOMATION: '0', OPENWAGGLE_AUTOMATION_EXTENSIONS_DIRECTORY: '/qa.json' }, null],
    [{ OPENWAGGLE_AUTOMATION: '1' }, null],
  ])('reads %j as %s', (environment, expected) => {
    expect(automationExtensionDirectoryPath(environment)).toBe(expected)
  })
})

describe('fetchPublishedExtensionDirectory', () => {
  it('reads the list from openwaggle.ai as JSON', async () => {
    const fetchResource = answering(new Response(LIST, { status: 200 }))
    await expect(fetchPublishedExtensionDirectory(fetchResource)).resolves.toBe(LIST)
    expect(fetchResource).toHaveBeenCalledWith(
      EXTENSIONS_DIRECTORY_URL,
      expect.objectContaining({ method: 'GET', headers: { Accept: 'application/json' } }),
    )
  })

  it.each([
    ['an error status', new Response('nope', { status: 503 }), /HTTP 503/],
    [
      'a declared size over the limit',
      new Response('{}', {
        headers: { 'content-length': String(EXTENSIONS_DIRECTORY_LIMITS.MAX_BYTES + 1) },
      }),
      /larger than OpenWaggle accepts/,
    ],
    [
      'a body that grows over the limit',
      new Response(new Uint8Array(EXTENSIONS_DIRECTORY_LIMITS.MAX_BYTES + 1)),
      /larger than OpenWaggle accepts/,
    ],
  ])('refuses %s', async (_name, response, message) => {
    await expect(fetchPublishedExtensionDirectory(answering(response))).rejects.toThrow(message)
  })

  it.each([
    [
      'a timeout',
      Object.assign(new Error('aborted'), { name: 'TimeoutError' }),
      /did not answer within 15 seconds/,
    ],
    [
      'a network failure',
      new TypeError('fetch failed'),
      /Could not reach openwaggle.ai: fetch failed/,
    ],
  ])('says what went wrong on %s', async (_name, error, message) => {
    const fetchResource: ExtensionDirectoryFetch = () => Promise.reject(error)
    await expect(fetchPublishedExtensionDirectory(fetchResource)).rejects.toThrow(message)
  })
})

describe('makeFilesystemExtensionDirectoryRepository', () => {
  let root = ''
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-extension-directory-'))
  })
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  function repository(overridePath: string | null = null) {
    return makeFilesystemExtensionDirectoryRepository({
      cachePath: path.join(root, 'nested', 'cache.json'),
      snapshotPath: path.join(root, 'snapshot.json'),
      overridePath,
      fetchResource: answering(new Response(LIST)),
    })
  }

  it('keeps the fetched list and reads it back with its time', async () => {
    const files = repository()
    expect(await Effect.runPromise(files.readCache())).toBeNull()
    await Effect.runPromise(files.writeCache({ text: LIST, fetchedAt: 42 }))
    expect(await Effect.runPromise(files.readCache())).toEqual({ text: LIST, fetchedAt: 42 })
  })

  it('reports a kept copy it cannot read as a failure', async () => {
    await fs.mkdir(path.join(root, 'nested'))
    await fs.writeFile(path.join(root, 'nested', 'cache.json'), '{"text":1}')
    await expect(Effect.runPromise(repository().readCache())).rejects.toThrow(
      /not an extension list copy/,
    )
  })

  it('reads the shipped copy, or nothing when the build has none', async () => {
    expect(await Effect.runPromise(repository().readSnapshot())).toBeNull()
    await fs.writeFile(path.join(root, 'snapshot.json'), LIST)
    expect(await Effect.runPromise(repository().readSnapshot())).toBe(LIST)
  })

  it('reads an automation override, and fails when the named file is missing', async () => {
    expect(await Effect.runPromise(repository().readOverride())).toBeNull()
    const overridePath = path.join(root, 'fixture.json')
    await expect(Effect.runPromise(repository(overridePath).readOverride())).rejects.toThrow(
      /automation extension list/,
    )
    await fs.writeFile(overridePath, LIST)
    expect(await Effect.runPromise(repository(overridePath).readOverride())).toBe(LIST)
  })
})

describe('FilesystemExtensionDirectoryRepositoryLive', () => {
  it('reads the shipped copy beside the app in a packaged Host that runs as plain Node', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-extension-snapshot-'))
    onTestFinished(() => fs.rm(root, { recursive: true, force: true }))
    // The standalone Linux Host tarball: `standalone.json` makes it packaged, `app/` is its root.
    bindHostShellIdentityForTest({ appRoot: path.join(root, 'app'), isPackaged: true })
    onTestFinished(() => bindHostShellIdentityForTest())
    const electronResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    Object.defineProperty(process, 'resourcesPath', { value: undefined, configurable: true })
    onTestFinished(() => {
      if (electronResources) Object.defineProperty(process, 'resourcesPath', electronResources)
      else Reflect.deleteProperty(process, 'resourcesPath')
    })
    await fs.writeFile(path.join(root, 'extensions-directory.json'), LIST)

    const snapshot = await Effect.runPromise(
      Effect.provide(
        Effect.flatMap(ExtensionDirectoryRepository, (files) => files.readSnapshot()),
        FilesystemExtensionDirectoryRepositoryLive,
      ),
    )
    expect(snapshot).toBe(LIST)
  })
})
